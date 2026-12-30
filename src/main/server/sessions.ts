import { withAudioKind } from '@shared/contract-attachments'
import { isReviewSeat } from './reviews/seats'
import { plainWords } from './placement'
import { beforeHereFor, currentLedger, factsOfWorkspace } from './playbook/ledger'
import { ONE_KIND_ASK_MS, ONE_KIND_WITHHELD, repoInstructionsAt, setOneKindSource } from './work/oneKind'
import { maskGuestAddresses } from '@shared/work/guestChip'
import { WORK_PROVIDERS } from '@shared/work/providers'
import type { EventsPage } from '@shared/wire'
import type { EventWindow, RemoteEventRead } from './wire'
import { nanoid } from 'nanoid'
import { sweepThreadAttachments } from './attachmentUploads'
import { attachmentDir } from './attachmentDir'
import { ThreadNotes } from './threadNotes'
import { boundNotes, emptyNotes, NOTES_AFTER_COMPACTION_MAX, NOTES_STREAK_LIMIT, statusChange, withStatus } from '@shared/notes'
import { SISTER_REFUSED, sisterProviderRefusal } from '@shared/sister'
import { ORDER_HELD_PAUSED, ORDER_HELD_RECOVERY, ORDER_HELD_UNSTARTED, ORDER_WAITS_ON_QUESTION } from '@shared/batchWords'
import type { SummarySpan } from './statusSummary'
import { fitLine, STATUS_MAX_CHARS, type ProjectShip } from '@shared/contract-batch'
import { addonTitle } from '@shared/addonNames'
import { contextThrashRow, isThrashing, recentCompactions } from '@shared/contextThrash'
import { isStopEcho, steersToAnswer, type HeldSteer } from './stopSteer'
import { COMPACT_COMMAND, isCompactCommand, isQueuedCommand } from '@shared/compactCommand'
import { claudeCompactCeiling, COMPACT_SHARE } from '@shared/compaction'
import { forwardForHarness, materialLineOf } from '@shared/forward'
import {
  isCommitCall,
  isNoteDecisionCall,
  isPostStatusCall,
  isNotesCall,
  notesAfterCompaction,
  notesForPlanHandoff,
  NOTES_REMINDER_COMMIT,
  NOTES_REMINDER_CONTEXT,
  NOTES_REARM_MS,
  NOTES_REMINDER_FRACTION,
  NOTES_REMINDER_RESET_FRACTION,
  asksQuestion,
  wrapAsk,
  STATUS_BACK_LINE,
  STATUS_QUIET_LINE,
  STATUS_STALE_LINE,
  wrapSteer
} from './notesPrompts'
import { QuietReplies } from './statusWake'
import { wrapThreadWord, type WordFrom } from '@shared/threadWord'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve as resolvePath } from 'node:path'
import { CreateSessionParams, SuccessorPickSchema, type CreateSessionInput } from '@shared/contract'
import { COMPACTING_WORDS, noAnswerWords, providerWaitWords, retryWords, thenYourMessage, twoSendsWords } from '@shared/statusWords'
import { computerActivity } from '@shared/computer/words'
import type { SessionBatchResult } from '@shared/contract'
import { batchChildIds, QUEUE_LEFT_BEHIND, runSessionBatch, type SessionBatchAction } from './sessionBatch'
import { JOB_LOOK_MS, SLOT_WAIT_WORDS, ThreadScheduler, type CallerCap, type QueuedLine } from './scheduler'
import { CallsInFlight, STEER_MOVE_FLOOR_MS } from './steerMove'
import { OpenCalls, type DrainThread } from './updateDrain'
import { DRAIN_PARKED_SETTING, DRAIN_QUEUED_DETAIL, parkedNudge, readParked } from '@shared/updateDrain'
import { EndedRuns, RunsInFlight, detached } from './runItems'
import { WaitEnds, waitEndedNote, type DueWait } from './waitEnd'
import type { Admission } from './admission'
import type { AwayChange, AwayService } from './away'
import { askDeciderOf, awayVerdict, decideAsk, type AskDecider, type AwayVerdict } from '@shared/away'
import type { KeyThread } from '@shared/workspaceKey'
import { AWAY_APPROVAL_REPLY, AWAY_MECHANICS, AWAY_QUESTION_REPLY, MESSAGE_QUESTION_REPLY, UNASKED_QUESTION_REPLY, awayBlock } from './awayPrompts'
import { decidedLine, recommendedOf } from '@shared/questions'
import { approvalLine } from '@shared/approvalLine'
import { CODE_CARD_TOOL, codeCardTitle, isCode, type CodeCardInput } from '@shared/computer/codeCard'
import { CATALOG, clampReasoning, isModeRung, modelInfo, offersWiderWindow, resolveModel, visibleCatalog, visibleModels, type ProviderId, type Reasoning } from '@shared/catalog'
import { raiseStart } from '@shared/playbook/floor'
import type {
  AgentEvent,
  Attachment,
  BackgroundTask,
  BackgroundWork,
  EventRow,
  Failure,
  SessionMeta,
  SessionStatus,
  SteerState
} from '@shared/events'
import { passOf, passThread } from '@shared/batchPass'
import { type AgentTitleOf, BUSY_LINE_MAX, busyLine, cutAtWord, itemTimes, notStartedLine, waitingOnLine, watchSubject } from '@shared/watch'
import { headItem, runPhrase } from '@shared/runWords'
import type { ThreadOutcome } from '@shared/work/threadRecord'
import { usedAfter, type ServerUse } from '@shared/servers/used'
import type { WorkingOn } from '@shared/work/working'
import { blockedDetail, blockedWords } from '@shared/batchWords'
import { accountSetupFix, classifyFailure, type GatewayRefusal, NO_META_KEY_MESSAGE, stopLimitOf, UNKNOWN_CAUSE } from './failureKind'
import { hisZone } from './zone'
import { LimitResumer, RESUME_TICK_MS, type ResumerHost } from './limitResume'
import { clockWords } from '@shared/etaWords'
import { continueWords, FABLE_FALLBACK_MODEL, gaveUpWords, isFableModel, isFallbackModel, noRoomLine, RESUME_NIGHT_MS, resumedWords, resumeReason, roomReturnsWords, stopWhyOf } from '@shared/limitResume'
import { backOnWords, decideReturn, fallWords, nextFall, type FableFall } from '@shared/fableReturn'
import { seedFableFalls } from './fableReturn'
import { afterLaunch } from './launchFacts'
import { RESUMED_ON_OPUS_WORDS } from '@shared/limitStrip'
import { DEFAULT_LIMIT_SETTINGS, type LimitSettings } from '@shared/contract-limits'
import {
  LIVE_STATUSES,
  foldContinuableError,
  foldFailure,
  foldGoal,
  summarizeRootTree,
  type GoalState,
  type RootTreeSummary,
  isSettleReport
} from '@shared/session-lifecycle'
import { isAccountProvider, isHeldProvider, pickedProviderOf, routedProviderOf, SIGN_IN_NAME, type AccountPins, type AccountProvider, type AccountRoute } from '@shared/accounts'
import { resolvePin, type ResolvedPin, type RouteOptions } from './accountRouting'
import type { AwayNotice, EndedTask, LimitWindow, LinkFrom, PreambleStamp, RunLife, SessionRepo, UserTextBy } from '@shared/events'
import { openedReposOf, reposOpenTo } from '@shared/openedRepos'
import type { NeedClear } from '@shared/needEnds'
import { writtenByOwner } from '@shared/events'
import type { UsageWindow } from 'aliax-core'
import { foldEvent, foldLog, newFoldState, reviveTodo, serializeTodo, toFoldRow } from './folds'
import { FOLD_VERSION, UNARCHIVE_CHUNK, type FoldRow, type ResumeAfterBootRow } from './db'

/** How a harness words a 401 the gateway could not route around (codex: "workspace routing discovery unauthorized (401)"). */
const UNAUTHORIZED_WORDING = /unauthorized|\(401\)/i
/** A user row no caller claimed: the app wrote it (events.ts UserTextBySchema). */
const APP_WROTE: UserTextBy = { kind: 'app' }
/** Under a message a restart cut on its way to the harness (`resumeStopped`). */
export const MAYBE_UNREAD = 'Docket restarted just as this message was sent. The thread may not have read it: send it again if it does not answer it.'
/** The same, to the thread itself. */
const MAYBE_UNREAD_NUDGE = ' A message was sent to you just before the restart and may not have reached you: if you have no message left to answer, say that one did not come, so it can be sent again.'

/** The statuses a turn's phase lives through; any other drops it. */
const PHASE_STATUSES = new Set<SessionMeta['status']>(['starting', 'running', 'waiting'])
/** The statuses that end a person's Stop (the turn settled, or a new one
 *  starts); `running` and `waiting` keep it. */
/** How long after the floor a Stop left to the steer's own move checks that the move happened. */
const MOVE_CHECK_MS = 3_000
/** How long a person's Stop holds the queue for the harness's cancel receipt (interruptHeld). */
const RECEIPT_WAIT_MS = 5_000
const STOP_CLEARING_STATUSES = new Set<SessionMeta['status']>(['idle', 'error', 'watching', 'stopped', 'done', 'starting'])
/** Thrown to everyone waiting on a boot the person stopped: the rows are
 *  written, the handle is down, and nothing is to be sent. */
class BootStopped extends Error {
  constructor() {
    super('stopped while booting')
  }
}
/** How long a gateway refusal explains the error row that follows it. */
const REFUSAL_FRESH_MS = 2 * 60_000
/** The continue's reason after the failure card's Compact and retry. */
/** The one admission's words for a thread whose tree he paused (`restartRefusal`). */
export const PAUSED_TREE_REFUSAL = 'its tree is paused'

export const CONTINUE_AFTER_COMPACT = 'the conversation outgrowing its context window; it has just been compacted to make room'

/** How long a fold's watermark may lag its log on disk while no output of it moved. */
const FOLD_LAND_MS = 10_000
/** The account provider whose picture says when a thread's limit lifts. */
const limitProviderOf = (meta: Pick<SessionMeta, 'provider' | 'model'>): AccountProvider | null => pickedProviderOf(meta.provider, meta.model)
import {
  WORKSPACE_NAME_MAX,
  type ProjectCleanup,
  type ProjectMeta,
  type ProjectMode,
  type ThreadType,
  type WorkspaceMeta
} from '@shared/domain'
import { BUILT_IN_DRIVERS } from './drivers'
import { listensUnder, SharedScanner, workUnder, type Scan } from './threadPorts'
import { isHeadless } from '../headless'
import { touchWarm } from './drivers/warm'
import { launchGate } from './drivers/installGate'
import { launchVersion } from './drivers/binaries'
import { generateTitle } from './drivers/title'
import type { ApprovalRequest, DriverHandle, RunSignal, SendOpts } from './drivers/types'
import { SendRefused, SendStoodDown, SteerUncertain } from './drivers/types'
import type { Store } from './db'
import { foldWorkspaces, stripWorkspaceTrailingSlashes, workspacePathKey } from './workspaceFold'
import { checkpointCwd } from './checkpoint'
import type { RepoCheckpoints } from './checkpointRepos'
import {
  addProjectWorktree,
  currentBranch,
  deleteLocalBranch,
  deleteRemoteBranch,
  ensureLocalExclude,
  isGitRepo,
  removeWorktree,
  strayWorktrees,
  switchBranch
} from './git'
import { sharePackages } from './worktreePackages'
import { gitConfigMtime, githubRepoFromRemote, originRemoteUrl } from './gitRemote'
import { stopProjectLsp } from './lsp'
import { explicitModels, mergeSeen, parseRules, withNewRowDefaults, tidyThreadRules, type OrchestrationRules, type ThreadRules } from '@shared/rules'
import { masterEditNotice, patchStanding, sameStanding, type AskSetting, type EffectiveRules, type StandingPatch } from '@shared/standingRules'
import { DEFAULT_THREAD_DEFAULTS, newThreadPermission, parseDefaults, type StartOn, type ThreadDefaults } from '@shared/defaults'
import type { DesignSystem } from '@shared/designSystem'
import type { PlanSettings } from '@shared/plans'
import { HOSTS_BALANCE_KEY, HOSTS_HELD_KEY, HOSTS_MARKS_KEY, HostSettingsSchema, parseIds, readMarks, type HostSettings } from '@shared/hostOrder'
import { parseBook, type ReviewBook } from '@shared/reviewBook'
import { REVIEW_BOOK_KEY } from './reviews/recipes'
import { BOOT_RESUME_GAP_MS } from './resumeAfterBoot'
import {
  completePlan,
  getPlanSettings,
  implementPlan,
  isPlanSettle,
  takeCompletion,
  linkPlanHandoff,
  plannerOf,
  reopenPlan,
  resolvePlanSettings,
  setPlanSettings,
  settlePlan,
  type CompleteResult,
  type ImplementOptions,
  type PlanFlowRegistry
} from './planFlow'
import { parseTurnPass, passActions, passEnabled, type TurnPass } from '@shared/turnpass'
import { effectiveReviewSettings, parseReviewSettings, type ReviewSettings } from '@shared/review'
import { parseBuildConfig, type BuildConfig, type EffectiveBuild } from '@shared/build'
import { detectBuild } from './build'
import {
  AppshotSettingsSchema,
  DEFAULT_APPSHOT_SETTINGS,
  type AppshotSettings
} from '@shared/appshots'
import { expandAppshots, threadFolders, withCaptureFacts } from './captureFacts'
import { CITE_CLAIM_MAX, type CiteSourceArgs } from '@shared/research'
import { isProjectPlanPath, ownProjectPlanPathFor, projectPlanPathFor } from '@shared/projectPlan'
import { inheritMilestoneLink } from './projectPlan'
import {
  isReportPath,
  mechanicsInSystemPrompt,
  planPathFor,
  planSeed,
  projectContext,
  reportPathFor,
  systemPromptMechanics,
  threadPreamble
} from './threads'
import { batchContext } from './batchContext'
import { batchToolsFor, computerMechanicsFor, reachesAppTools } from './apptools'
import { OWNER_PREFIX } from './remote/crossHostThreads'
import { askFarRule, batchMembershipOf, chatPinsItself, farMasterHost, farStarters, joinFarMaster, isMasterSession, isSubMaster, jobWorktree, masterDeclinedKey, masterMechanicsFor, masterPinNotice, notifyParentOfSettle, prototypeLooksLines, settleTargets } from './orchestration'
import { batches } from './batch'
import { namedRows } from './projectLinks'
import { configChanged, configChangedWords, configState, folderHead, IN_PLAIN_FOLDER, plainFolder, repoFolder, repoFolderNow, setPlainFolders, type RepoFolder } from './plainFolder'
import type { ArchiveResult } from '@shared/contract'
import { MasterArchive, type ArchiveOptions } from './masterArchive'
import { ARCHIVE_PREFIX, HANDED_OVER, HANDOVER_PREFIX, SUCCESSOR_PREFIX, successorArchiveDue, successorAtFirst, successorCreate, successorStored, type SuccessorDeps } from './masterSuccessor'
import { foldTodo, newTodoFold, tallyOf, type TaskTally, type TodoFold } from './todos'
import { liveDiffOnStatus } from './livediff'
import { recordSendSpan, timed, whenLoopIdle, yieldUntilIdle } from './stalls'
import { FIRST_OUTPUT_GAVE_UP, FIRST_OUTPUT_SILENCE } from './drivers/silence'
import { SendSpans } from './sendSpans'
import type { GatewaySendTiming } from './gatewayCore'
import { applyRowChange, buildSessionIndex, type SessionIndex } from './sessionIndex'
import type { PickableChange } from './accounts'
import { agyRowOf } from './antigravityUsage'
import {
  appendJournal,
  INLINE_DIGEST_MAX_CHARS,
  inlineSeedDigest,
  removeMirror,
  scheduleMirror,
  seedJournal,
  writeDigestFile,
  fencedClearOf,
  writeThreadDigest
} from './mirror'
import type { ForeignThreadRead } from './crossHostAgents'
import { removePages } from './htmlRender'
import { composePreambled, decidePreamble, houseRules, normalizePreamble, PROJECT_RULE_WAIT_MS, repoFilesNotice } from './projectPreamble'
import { MasterRules } from './masterRules'
import { PlaybookPages } from './playbook/pages'
import type { Fact } from '@shared/playbook/facts'
import { floorOf, type Floor, type PlaybookPage } from '@shared/playbook/page'
import { signInCame, startedUnsigned } from './addons/ownSignIn'
import { ownRulesAtStart, ownServersStale } from './openServers'
import { serversCameTo } from './servers/tools'
import { carriesJob, fencedSession, projectPressRequired, projectThread, sessionScopeOf, statusOnlyReport, workspaceKindOf, type ContextChip } from '@shared/work'
import { isWorker } from '../worker'
import { ENDED_JOBS, type BareMove } from './sessionMove'
import type { FreezeOptions } from './remote/sessionMover'
import { jobLaterWords, linkedSectors, listed, LOST_JOB, noJobWords, notLinkedWords, ON_WORKER, unaskedWords, whyOf } from './work/links/rule'
import { JOB_SIGN_IN, JobNotReady } from './work/home/jobWait'
import type { LateJob } from './work/home/lateJob'
import type { PlainBlock, PlainFar } from './work/home/plainHere'
import { LINE_PREFIX, type KeptLine } from './fleet/keptJobs'
import { batchMayHold, checkLinked, earlierStarts, factsOnce, writerNeedsPress, hostOf, linkedWorkspaceName, marked, markedWireJob, oncePass, oneJob, pullOnce, reachConfirmed, readAnswer, readsNow, routineMayRun, sameJobThreads, sideOf, notWorkTypeWords, stampScope, WORK_CHATS_FOLDER, WORK_OFF, WORK_THREAD_TYPES, workEnabled, workFoldersRoot, workHomeOfSession, workPlanRefusal, workProviderRefusal, WorkRefused, EVERY_JOB, jobRowsOfRepo, linksOf, plainJobOf, plainJobsOf, plainRepoOf, recordStands, repoJobOf, standingJobsOf, workspaceOfSession, workspacesLinked, sameJob, wholeMaster, type ReadAnswer, type Reach, type ScopeFacts } from './work/scope'
import { composeWorkPreambled, repoNotice, linkPreambleHead, plainJobHead, shellStartsElsewhere, WORK_OWNER_NAME_SETTING, workPreamble } from './work/preamble'
import {
  newProjectLinkId,
  newWorkspaceLinkId,
  pairable,
  type CatalogLinkArgs,
  type ProjectLinkFacts,
  type ProjectSettingsBundle
} from '@shared/projectLinks'
import { NO_WORKTREE } from '@shared/ownWorktree'

import { THREAD_TITLES, isPlaceholderTitle as isPlaceholderTitleText } from '@shared/placeholderTitles'
import { looksRowKey } from '@shared/looks'
import { titleSeed } from '@shared/titleSeed'
import type { HeldRoute } from './gatewayWire'
import { quietMaster, quietWatchSettle, TURN_EDGE, turnByFromLog, turnByOf, type TurnBy } from './quietWakes'
import { PENDING_BUILD } from './looks'
import { isTrial, markTrial, TRIAL_NO_ANSWER, TRIAL_NO_APPROVAL, trialAttemptOf, trialHolds, trialMarkOf, trialProviderRefusal, unmarkTrial } from './modelTests/fence'

/** How far back `turnStartedBy` reads a turn's rows after a restart. */
const TURN_LOG_ROWS = 400

type SessionListener = (row: EventRow) => void
/** `producer` is notifyMeta's tag: which code pushed (the stall log's `pushes=` breakdown). */
type MetaListener = (session: SessionMeta, producer: string) => void

/** Cap for the transcript handoff sent to a new harness on provider switch. */
const HANDOFF_MAX_CHARS = 24_000

/** Providers whose harness resumes a thread by the native id the driver
 *  persists on every boot. One of their threads with history but no id has
 *  lost its native session (see recoverLostNativeSession). Antigravity's
 *  sessions live in one Google account's profile on one computer, so a
 *  thread that moved to another of either starts over from its transcript. */
const NATIVE_RESUME_PROVIDERS = new Set<string>(['claude', 'codex', 'cursor', 'antigravity'])

/**
 * Serialize the dialogue for a cross-provider switch: the new harness has no
 * native session to resume, so the conversation replays as context. Text
 * only — thinking and tool internals stay with the old harness.
 */
function transcriptHandoff(rows: EventRow[]): string {
  const turns: { role: 'User' | 'Assistant'; text: string }[] = []
  for (const { event } of rows) {
    let role: 'User' | 'Assistant'
    if (event.type === 'user-text') role = 'User'
    else if (event.type === 'assistant-text' && !event.delta && !event.parentCallId) {
      role = 'Assistant'
    } else continue
    const last = turns.at(-1)
    if (last?.role === role) last.text += `\n${event.text}`
    else turns.push({ role, text: event.text })
  }
  if (turns.length === 0) return ''
  let body = turns.map((t) => `${t.role}: ${t.text}`).join('\n\n')
  if (body.length > HANDOFF_MAX_CHARS) {
    body = `[earlier conversation trimmed]\n\n…${body.slice(-HANDOFF_MAX_CHARS)}`
  }
  return `<conversation-handoff>\nYou are taking over an ongoing conversation from another assistant. The transcript so far:\n\n${body}\n\nContinue seamlessly — do not re-introduce yourself or revisit settled questions.\n</conversation-handoff>`
}

/** Rows read per page when a reader walks a log back from its newest row. */
const LOG_PAGE_ROWS = 2_000

/** A thread's log newest page first, read only as far back as the caller walks: a long agent log is tens of
 *  thousands of rows, and what these readers want sits near its end. */
export function* logBackward(store: Store, sessionId: string): Generator<EventRow[]> {
  for (let before = store.lastSeq(sessionId) + 1; before > 1; before -= LOG_PAGE_ROWS) {
    yield store.events(sessionId, { afterSeq: Math.max(0, before - 1 - LOG_PAGE_ROWS), beforeSeq: before })
  }
}

/** The handoff from the log's tail: the dialogue back to where the cap trims it, never the whole log. */
export function handoffFromLog(store: Store, sessionId: string): string {
  const pages: EventRow[][] = []
  let chars = 0
  for (const page of logBackward(store, sessionId)) {
    const dialogue = page.filter(({ event }) => event.type === 'user-text' || (event.type === 'assistant-text' && !event.delta && !event.parentCallId))
    pages.unshift(dialogue)
    for (const { event } of dialogue) chars += (event as { text: string }).text.length
    if (chars > HANDOFF_MAX_CHARS) break
  }
  return transcriptHandoff(pages.flat())
}
/** `moved`: the threads went to another computer, they were not deleted. */
type RemovedListener = (sessionIds: string[], moved?: boolean) => void
/** Whose tool hold a line is: a computer step's (computer/rpc.ts) or a Work call's wait (work/waiting.ts). */
export type ToolHoldSlot = 'computer' | 'work'
type MovedListener = (rootId: string, sessionIds: string[], to: string) => void
type QueueListener = (sessionId: string, items: QueuedMessage[]) => void

/** Options a queued message carries to its eventual send. */
interface QueuedSendOpts {
  /** The thread's first message to reach its harness, though its brief is on the transcript already (a brief his Stop
   *  dropped before it went): it carries the first message's preamble. */
  first?: boolean
  provider?: ProviderId
  model?: string
  reasoning?: SessionMeta['reasoning']
  attachments?: Attachment[]
  newPass?: boolean
  /** A retry of a message whose user row is already on the transcript (the
   *  harness refused it); `first` is whether it opened the thread. */
  echoed?: { first: boolean }
  /** The first-output watchdog's one retry of this message: a second silence on it fails the turn (recoverSilence). */
  silenceRetry?: boolean
  /** That retry's text is the input the silent turn was handed, as it was prepared: sent as it is (sendTurn). */
  prepared?: boolean
  /** His Stops and Pauses when the watchdog queued that retry (haltsOf): one since ends it, through teardown, boot and
   *  the driver's dispatch. */
  haltsAt?: number
  /** A board order's receipt id, on its row (sendTurn): kept with a send held or put back, never handed to the driver. */
  receiptId?: string
  /** Into the live turn now (the composer's Steer), whatever the thread;
   *  a master steers without it. Never stored on the queued item. */
  steer?: boolean
  /** A person's steer: the id its `steer` rows name (the user row carries it). */
  steerId?: string
  /** Sent as a question (the composer's Ask): the row carries it and the harness reads it wrapped (wrapAsk). */
  ask?: boolean
  /** A board's order (Run again, End review and land): refused while the master waits on a question, and never taken
   *  as a card's answer, now or when it comes off the queue (`ORDER_WAITS_ON_QUESTION`). */
  order?: boolean
  /** That order's own id (`queue.add` `orderId`): the user row carries it to the master's account. */
  orderId?: string
  /** Who wrote the message; the user row carries it (events.ts UserTextBySchema). Absent: the app. */
  by?: UserTextBy
  /** A forward (forward.ts): its text is data. It never runs as a command (/compact, a codex /goal) and no /name in
   *  it is expanded; the user row carries the mark. */
  forward?: boolean
  /** This one message's own mark from `runPlan.sendGo` (SendArgs.goMark): told to `onHisText` as its row lands. */
  goMark?: string
  /** True only now (a nudge of the app's own, an order that runs out): waiting in the queue it is not saved, so a
   *  restart drops it. */
  passing?: true
  /** It went back to the queue with the reason on the row: nothing sends it again by itself, a boot neither. */
  refused?: boolean
}

/** A message of his as its row lands (`SessionRegistry.onHisText`). */
export type HisText = { text: string; midTurn: boolean; mark?: string }

/** A message into a thread's open turn, as a wait_for_agent there hears it: its words, whether it was sent as a question,
 *  and whose it is when a thread wrote it (its master, the thread that started it); absent, the person's. */
export type SteerHeard = { text: string; ask: boolean; from?: WordFrom['kind']; fromTitle?: string; order?: boolean }

/** What a send takes beside its words (SessionRegistry.send). */
export type SendArgs = RunSettings & {
  attachments?: Attachment[]
  newPass?: boolean
  echoed?: QueuedSendOpts['echoed']
  /** The first-output watchdog's one retry of this message (QueuedSendOpts.silenceRetry) */
  silenceRetry?: boolean
  /** Its text is the input the silent turn was handed, as it was prepared (QueuedSendOpts.prepared) */
  prepared?: boolean
  /** His Stops and Pauses when the watchdog queued it (QueuedSendOpts.haltsAt) */
  haltsAt?: number
  /** A board order's receipt id on its row (QueuedSendOpts.receiptId) */
  receiptId?: string
  /** Never kept over a restart when it has to wait (QueuedSendOpts.passing) */
  passing?: true
  /** QueuedSendOpts.refused */
  refused?: boolean
  /** `false`: the spawner opted this thread out of the project preamble */
  preamble?: boolean
  /** The standing rules another host sent with a subagent it spawned here, whose master this host cannot name (masterRules.ts blockFor) */
  standing?: EffectiveRules
  /** A person's steer: the user row carries the id, the driver is told it */
  steerId?: string
  /** Into the live turn (Send now on a queued item): wrapped as a steer */
  steer?: boolean
  /** Sent as a question (the composer's Ask): wrapped as one */
  ask?: boolean
  /** A board's order: never a card's answer (answerByMessage) */
  order?: boolean
  /** That order's own id: the user row carries it */
  orderId?: string
  /** `runPlan.sendGo`'s mark for this one message: `onHisText` hears it with the row, so the go is his for that row and no other (runPlan/) */
  goMark?: string
  /** startWith's hook: the first message's user row is on disk */
  onStored?: () => void
  /** startWith's hook too: run just before the first message's row is stored, with nothing awaited between; a throw
   *  stores and sends nothing (a far start its batch took out meanwhile, crossHostThreads.ts `keptBy`). */
  gate?: () => void
  /** A kept far start's first message (startWith's `kept`, crossHostThreads.ts `briefKept`): from its row's write until
   *  its driver has it, the brief is owed as a start (one owed-start record, `picked`, written with the row), so a
   *  host that stops between the two sends it once at its next boot (`restoreOwedStarts`). */
  owed?: true
  /** Queue item's existing insertion time. */
  ts?: number
  /** Who wrote the message; the user row carries it. Absent: the app. */
  by?: UserTextBy
  /** A forward: data, never a command (QueuedSendOpts.forward). */
  forward?: boolean
  /** Released by the queue, which judged it may go (drainQueue, Send now): a /compact holds the compaction record
   *  already, and words pass the wait behind one. */
  released?: boolean
  /** When a queued message was submitted (its queue time): its row carries it (`submittedAt`). */
  submittedAt?: number
  /** The caller reports delivery (deliver.ts): the send returns only once the harness took the turn (SendOpts.receipt),
   *  and throws when it refused it. */
  receipt?: boolean
  /** A host-made start (the scheduler's queued kickoff): the last check, read by the driver at its provider dispatch
   *  (SendOpts.still). Standing down keeps the message owed at the front of the queue. Never stored with the message. */
  still?: () => boolean
  /** The thread's first message to reach its harness though its brief is on the transcript (QueuedSendOpts.first). */
  first?: boolean
  /** With `still`: which of his words overtook the kickoff, from his counters (never a reading of the tree); null while
   *  neither has moved. */
  cause?: () => 'pause' | 'stop' | null
  /** A queue item a release took (drainQueue, Send now), saved until the driver's last check hands it over (`still`):
   *  whether the release still holds it (read before any boot), and its echo once its row is written. */
  handing?: { holds: () => boolean; stored: (retry: QueuedSendOpts) => void; back: (error?: unknown) => void; stopped: () => boolean }
}

/** Where a send went, on the host's own record: handed to a harness (or a card it answered), kept in the queue (a
 *  pause, the running cap, a harness that would not start or takes no words mid-turn), or nowhere (stopped while it
 *  booted, the host closing). */
export type SendOutcome = 'sent' | 'queued' | 'failed'

/** Where a steer into a live turn went: into it, a turn of its own (a fresh harness), back to the queue, or nowhere. */
export type SteerOutcome = 'steered' | 'sent' | 'queued' | 'failed'

/** What queueAdd did with the message: queued it, or steered it into the live turn. */
export type QueueAddResult = { kind: 'queued'; item: QueuedMessage } | { kind: 'steered'; id: string }

export interface QueuedMessage extends QueuedSendOpts {
  id: string
  text: string
  ts: number
  /** On the wire: the item is an echoed send, its user row already on the transcript (the composer skips it). */
  stored?: boolean
}

/** A subagent settle report headed for its parent's harness. */
interface AgentReport {
  text: string
  agentId: string
  title: string
  status: string
  /** No `agent-report` row: the sender's own rows are the transcript's record (a landing's gate and review rows, mergeReview.ts). */
  quiet?: boolean
  /** A thread's or subagent's settle (orchestration.ts notifyParentOfSettle, another host's `settled`): the newest one
   *  an agent has parked is the one read, and a settle the reader already holds is dropped (`dropSettleReports`). */
  settle?: boolean
  /** A settle's source runs inside the Work fence (true) or outside it (false), as its sender knew it. Absent from a
   *  report parked before the fence was kept: a reader outside the fence takes it as its state alone unless its source,
   *  still here, is plain code (`takeReports`, A R9-S6). */
  fenced?: boolean
  /** Which settle this is, where one sender settles several things (a batch's deploy watches): one parked per key;
   *  absent, the sender's id. The sender's id stays what the transcript shows. */
  settleKey?: string
  /** Parked without a wake (a quiet watch settle, quietWakes.ts): it rides the reader's next turn, whatever starts it. */
  held?: boolean
  /** Another host's settle: when that host read it, by its clock. A read of the agent there drops it only when the
   *  read is as new (`dropSettleReports` `upTo`). */
  settledAt?: number
  /** It carries what its host gave up on and why, which no read there repeats: a read never drops it. */
  gaveUp?: boolean
  /** Another host's settle: which one, fixed there (the status row it settled on). A read that names it, or a newer
   *  one, drops it whatever the two times say (`dropSettleReports` `settleSeq`). */
  settleSeq?: number
}

/** The box (headless Linux) and macOS: release idle harnesses and park quiet watches sooner to free memory and slots. */
const COMPACT_HOST = (process.platform === 'linux' && isHeadless()) || process.platform === 'darwin'
/** Dispose idle harness handles after this long; resume restores them. One minute on the box and Macs, two elsewhere:
 *  every built-in harness resumes its session, the prompt cache lives on the provider's side, and the warm pool usually
 *  has a process of the shape ready (T3 Code #49083). A driver may keep its own (`idleDisposeMs`: Pi's 30). */
export const IDLE_DISPOSE_MS = (COMPACT_HOST ? 60 : 120) * 1000
/** A watching thread whose harness is quiet (`DriverHandle.quiet`) is parked after this long (sweepIdle). */
export const WATCH_PARK_MS = (COMPACT_HOST ? 60 : 90) * 1000
/** How often the idle sweep looks. */
export const IDLE_SWEEP_EVERY_MS = 20_000
/** How many harnesses that are due one turn of the loop puts down (sweepIdle). */
export const SWEEP_A_TURN = 5
/** A process the agent left below an idle harness (threadPorts.ts `workUnder`) keeps it up this long after the thread's
 *  last activity and no longer: no task names it, so nothing else would end the hold. */
export const WORK_HOLD_MS = 30 * 60_000
/** While such a process keeps a harness a queued thread waits for, how often it is looked for again (reclaimIdle). */
const WORK_LOOK_EVERY_MS = 5_000
/** One wait_for_agent in flight (holdWait): `stale` once the turn that made it ended under it (a wait over the
 *  bridge carries no abort and can outlive its turn); `back` while its answer waits for a slot, ending that wait. */
type HelperWait = { stale: boolean; back: (() => void) | null }
/** An idle harness holds its slot this long before a queued thread may take it (reclaimIdle). */
const RECLAIM_GRACE_MS = 3000
/** How long after a remote gave no answer for a project thread's repo files before a spawn asks it again (`kindTextDue`). */
const KIND_TEXT_RETRY_MS = 10 * 60_000
/** How long a running thread may stand with no harness behind it before it reads stopped. */
export const HARNESS_GONE_GRACE_MS = 20_000
const HARNESS_GONE_SWEEP_MS = 5_000
/** A resume its job's home did not answer is tried again after this, twice as long after each miss, up to the most. */
const JOB_AGAIN_MS = 30_000
const JOB_AGAIN_MOST_MS = 5 * 60_000

/** What an event says the thread is doing, for the tab strip — text plus
 *  the kind that tints the spinner (investigate/edit/think).
 *  value = new activity, null = turn settled (clear), undefined = no
 *  opinion (deltas, results, and other chatter never churn the tabs). */
type Activity = { text: string; kind: NonNullable<SessionMeta['activityKind']> }

/** A send's or a continue's asked-for model; absent fields keep the row's. */
export type RunSettings = {
  provider?: ProviderId
  model?: string
  reasoning?: SessionMeta['reasoning']
}

/** What a thread's first message carries into `startWith`. */
/** A code thread a job's thread started here whose job could not be confirmed yet (`lateJobOf`), by thread. */
const LATE_JOB_PREFIX = 'job.late.'
/** How the line that a thread's job does not work here yet opens (`sayPlainBlock`, `keepLateJob`), so it is found again when it does. */
const PLAIN_BLOCK_LEAD = 'About this thread\'s job: '
const NO_JOB_MEANWHILE = "If the task needs the job's files, documents, mail or Outbox before then, say so in your reply; do not go another way to them."
/** The line both kinds of such a thread hear once the job answers. */
const JOB_CAME = "The job's tools work in this thread now."

export type StartWithOpts = RunSettings & {
  attachments?: Attachment[]
  /** `false`: the spawner opted this thread out of the project preamble */
  preamble?: boolean
  /** The standing rules another host sent with a subagent it spawned here (masterRules.ts blockFor) */
  standing?: EffectiveRules
  /** Work: the routine run that starts the thread, stamped on its row. The host's to say (work/threads.ts), never a client's: a create param could pass for a routine's run and use its grants. */
  routineRunId?: string
  /** Work: a Work thread on another host starts this one (remote/crossHostThreads.ts, which checked the caller's scope): its preamble reads as a child's, and a master this host does not hold may own it. */
  farWork?: boolean
  /** The receiver's decision about the caller's line, taken before storing a far start. */
  farStarter?: SessionMeta['farStarter']
  /** Only the sending host can name a far writer as press-only. */
  projectPress?: true
  /** The most access the asker may give the thread (`newThreadPermission`): a paired key without approve. */
  ceiling?: SessionMeta['permission']
  /** A thread of another host started this one across a workspace link (remote/crossHostThreads.ts, which checked the link): the stamp its row carries. */
  linkFrom?: LinkFrom
  /** A plain thread or a helper another host started here (work/home/plainHere.ts): its repo's links are brought up to
   *  date and the job's home is asked before the thread is made. */
  plainFar?: PlainFar
  /** That start or helper could not have its job confirmed here (`linkFrom` names it, with no sector): it comes later. */
  lateJob?: LateJob
  /** Who wrote the first message; its user row carries it (events.ts UserTextBySchema). Absent: the app. */
  by?: UserTextBy
  /** A model-test attempt (modelTests/runner.ts): the trial mark and the scratch folder it runs in. The host's word alone, never a client's. */
  trial?: { attemptId: string; cwd: string; /** Its test's "Fence attempts": the walls apply. Fenced unless the runner says not. */ fenced?: boolean }
  /** The folder it works in though its project names another: a start from the work the box kept (startAgain.ts `startFromWip`). The host's word alone, never a client's. */
  cwd?: string
  /** Run once the thread exists and before its message (a window's folded steps, createSteps.ts). A failure stops the
   *  message and keeps the thread, as the window's own step between its create and its send left it. */
  before?: (created: SessionMeta) => Promise<void>
  /** A batch's start another host sent, kept by this host's receiver until its brief is stored
   *  (remote/crossHostThreads.ts `underChildId`): that record owns the brief, so the row owes none here and a boot's
   *  `dropUnbriefed` leaves it to the receiver, which sends the kept brief once. `stored` runs as the brief's row reaches
   *  disk, in the same step. */
  kept?: { stored: () => void; gate?: () => void }
}

// ── thread references (send)─────────────────────────────────────────

/** What a thread-picked seed the reach rule gives its recipient as state reads as: no title, no words. */
export const SEED_LEFT_OUT = 'a seed thread (left out: it is outside this thread\'s reach)'

/** Every form of a reference's token becomes the mention; with none in the text, the mention is appended. */
export function replaceTokens(text: string, tokens: string[], mention: string): string {
  const present = tokens.filter((t) => text.includes(t))
  if (!present.length) return `${text}\n\n${mention}`
  // The longest token first: `@thread:<host>:<id>` before a bare `@thread:<id>`.
  return present.sort((a, b) => b.length - a.length).reduce((out, t) => out.replaceAll(t, mention), text)
}

/** A projectless session reads a reference inline, after the message. */
function inlineReference(text: string, tokens: string[], title: string, digest: string, host?: string): string {
  const named = tokens.some((t) => text.includes(t))
  const out = named ? replaceTokens(text, tokens, `thread "${title}" (referenced below)`) : text
  const hostAttr = host ? ` host=${JSON.stringify(host)}` : ''
  return `${out}\n\n<thread-reference title=${JSON.stringify(title)}${hostAttr}>\n${maskGuestAddresses(digest)}\n</thread-reference>`
}

/** The settings key of his Stop's durable mark (SessionRegistry.recordStop, R4-S2). */
const STOP_MARK = 'stop-mark:'

/** Why a marked thread left in a shared checkout by an older version takes no turn (R2-S4). */
export const LEGACY_SHARED_MARKED = 'This thread ran in a folder other threads share. Start a new one from the job.'

/**
 * A reference to a thread on another host: its digest (read there) lands in
 * the same `.temp-code/refs/<id>.md` a local reference gets, or inline for a
 * projectless session; a host out of reach leaves one line saying so. A
 * source inside the Work fence, or one whose host does not say (an older
 * host), is never a file in the checkout: inline, where no later reader of
 * the folder can open it (R1-S3).
 */
export async function foreignReference(text: string, tokens: string[], name: string, read: ForeignThreadRead, cwd: string | null): Promise<string> {
  if (!read.ok) return replaceTokens(text, tokens, `thread "${name}" on ${read.hostName} is unreachable (${read.why})`)
  let digest = read.digest
  if (digest.length > INLINE_DIGEST_MAX_CHARS) digest = `_[earlier turns trimmed]_\n\n…${digest.slice(-INLINE_DIGEST_MAX_CHARS)}`
  if (!cwd || read.fenced !== false) return inlineReference(text, tokens, read.title, digest, read.hostName)
  const rel = await writeDigestFile(cwd, read.sessionId, digest)
  const from = read.projectName ? ` from project "${read.projectName}"` : ''
  return replaceTokens(text, tokens, `@${rel} (thread "${read.title}"${from} on ${read.hostName})`)
}

/** The header line of a watching thread: what it waits on. One task is
 *  named in the model's words; anything more is counted (watchPhrase). */
const WATCH_LINE_MAX = 120
export function watchLine(bg: BackgroundWork | null | undefined, titleOf?: AgentTitleOf): string {
  const line = `Waiting on ${watchSubject(bg, titleOf)}`
  return line.length > WATCH_LINE_MAX ? `${line.slice(0, WATCH_LINE_MAX - 1)}…` : line
}

/** The provider phase's words; past PROVIDER_WAIT_MS the seconds line takes over. */
const WAITING_PROVIDER_LINE = 'Waiting for the provider'

/** A sleep's length as its line says it: "45s", "30m", "2h", "1h 30m". */
export function sleepSpan(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m}m`
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`
}

/** The words of a turn's phase before its first content (events.ts `phase`). A Work thread names no CLI (`work`). */
export function phaseLine(event: Extract<AgentEvent, { type: 'phase' }>, work = false): string | null {
  switch (event.phase) {
    case 'cli-starting':
      return work ? 'Starting' : 'Starting the CLI'
    case 'initializing':
      return 'Initializing'
    case 'waiting-provider':
      return WAITING_PROVIDER_LINE
    // The model's own sleep (Codex's `sleep` item): "Waiting 30m".
    case 'sleeping':
      return event.sleepMs ? `Waiting ${sleepSpan(event.sleepMs)}` : 'Waiting'
    case 'retrying': {
      const r = event.retry
      if (!r) return 'Retrying'
      if (r.reason?.startsWith('of ')) return retryWords({ why: 'reconnecting', attempt: r.attempt, of: r.reason.slice(3).trim() })
      // Only a 529 is the provider overloaded. A 503 is anything unavailable on the way, Aliax's "no usable sign-in"
      // among them (the CLI files it as a server error): it reads as a plain retry, never as Anthropic's load.
      const why = r.reason === 'HTTP 429' ? 'rate-limited' : r.reason === 'HTTP 529' ? 'overloaded' : 'retrying'
      return retryWords({ why, attempt: r.attempt, delayMs: r.delayMs })
    }
    default:
      return null
  }
}

const THINKING_ACTIVITY: Activity = { text: 'Thinking', kind: 'think' }
const COMPACTING_ACTIVITY: Activity = { text: COMPACTING_WORDS, kind: 'think' }

function activityOf(event: AgentEvent, work = false): Activity | null | undefined {
  if (event.type === 'status') {
    return event.status === 'running' ? { text: 'Thinking', kind: 'think' } : null
  }
  // A phase is the turn's own word for its wait; cleared, the turn is back to thinking.
  if (event.type === 'phase') {
    const text = phaseLine(event, work)
    return { text: text ?? 'Thinking', kind: 'think' }
  }
  if (event.type === 'tool-call' && !event.partial && !event.parentCallId) {
    if (event.display?.app) {
      return {
        text: event.display.action ? `${event.display.action}` : `Using ${addonTitle(event.display.app)}`,
        kind: 'investigate'
      }
    }
    return describeTool(event.name, event.input)
  }
  return undefined
}

const fileOf = (p: unknown): string | null =>
  typeof p === 'string' && p ? (p.split('/').pop() ?? null) : null

/** The command a Bash call is named by: the first word of its first segment
 *  that is not a `cd`, an `export` or a `NAME=value` ("cd /x && MAVEN_OPTS=-X
 *  mvn package" is mvn); a line that is only those keeps its first word. */
function commandLead(command: string): string {
  const words = (seg: string): string[] => seg.trim().split(/\s+/).filter(Boolean)
  const segments = command.split(/\s*(?:&&|\|\||;|\n)\s*/)
  for (const seg of segments) {
    const rest = words(seg).filter((w, i, all) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !(i === 0 && all.length > 1 && w === 'exec'))
    if (rest.length && rest[0] !== 'cd' && rest[0] !== 'export') return rest[0]
  }
  return words(command)[0] ?? ''
}

function describeTool(name: string, input: unknown): Activity {
  const i = (input ?? {}) as Record<string, unknown>
  switch (name) {
    case 'Read':
      return { text: `Reading ${fileOf(i.file_path) ?? 'a file'}`, kind: 'investigate' }
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return {
        text: `Editing ${fileOf(i.file_path ?? i.notebook_path) ?? 'a file'}`,
        kind: 'edit'
      }
    case 'Bash': {
      const cmd = typeof i.command === 'string' ? commandLead(i.command) : ''
      return { text: cmd ? `Running ${fileOf(cmd) ?? cmd}` : 'Running a command', kind: 'edit' }
    }
    case 'Grep':
    case 'Glob':
      return { text: 'Searching', kind: 'investigate' }
    case 'WebSearch':
    case 'WebFetch':
      return { text: 'Browsing', kind: 'investigate' }
    case 'Task':
      return { text: 'Delegating', kind: 'think' }
    case 'TodoWrite':
      return { text: 'Planning', kind: 'think' }
    case 'AskUserQuestion':
      return { text: 'Asking you', kind: 'think' }
    case 'Skill':
      return { text: typeof i.skill === 'string' && i.skill.trim() ? `Using skill ${i.skill.trim()}` : 'Using a skill', kind: 'think' }
    default: {
      // A computer call says what it does in which app (src/shared/computer/words.ts).
      const computer = computerActivity(name, input)
      if (computer) return computer
      // An MCP tool is named by its tool alone (`mcp__app__update_notes`,
      // `mcp__orchestrator__spawn_agent`): the app's and the orchestrator's
      // have words of their own, any other reads as its server.
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
      const known = TOOL_WORDS[mcp ? mcp[2] : name]
      if (known) return known
      if (mcp) return { text: `Using ${addonTitle(mcp[1])}`, kind: 'investigate' }
      return { text: `Using ${humanizeToolName(name)}`, kind: 'investigate' }
    }
  }
}

/** The words for the tools with no input worth reading: the CLI's task
 *  tools, the app's tools, the orchestrator's, and the CLI's own planning,
 *  scheduling and workflow tools. Never a raw name. */
const TOOL_WORDS: Record<string, Activity> = {
  TaskCreate: { text: 'Creating a task', kind: 'think' },
  TaskUpdate: { text: 'Updating tasks', kind: 'think' },
  TaskList: { text: 'Listing tasks', kind: 'investigate' },
  TaskGet: { text: 'Reading a task', kind: 'investigate' },
  TaskStop: { text: 'Stopping a task', kind: 'edit' },
  update_notes: { text: 'Updating notes', kind: 'edit' },
  post_status: { text: 'Posting a status', kind: 'think' },
  note_decision: { text: 'Noting a decision', kind: 'think' },
  note_asks: { text: 'Noting what you asked for', kind: 'think' },
  plan_complete: { text: 'Completing the plan', kind: 'think' },
  merge_branch: { text: 'Landing the branch', kind: 'edit' },
  report_findings: { text: 'Reporting findings', kind: 'think' },
  ReportFindings: { text: 'Reporting findings', kind: 'think' },
  batch_rules: { text: 'Setting batch rules', kind: 'think' },
  batch_gate: { text: 'Running the gate', kind: 'edit' },
  deploy_watch: { text: 'Watching the deploy', kind: 'investigate' },
  adopt_thread: { text: 'Adding a thread', kind: 'think' },
  archive_threads: { text: 'Archiving threads', kind: 'think' },
  restart_elsewhere: { text: 'Starting a thread again elsewhere', kind: 'think' },
  move_thread: { text: 'Moving a thread', kind: 'think' },
  needs_you: { text: 'Raising a needs-you item', kind: 'think' },
  pin_look: { text: 'Pinning a look', kind: 'edit' },
  build_look: { text: 'Starting the build', kind: 'think' },
  app_start_thread: { text: 'Starting a thread', kind: 'think' },
  app_read_thread: { text: 'Reading a thread', kind: 'investigate' },
  app_list_threads: { text: 'Listing threads', kind: 'investigate' },
  spawn_agent: { text: 'Spawning an agent', kind: 'think' },
  // A wait the registry tracks says its agents by title (statusWordsOf); this is one on another host.
  wait_for_agent: { text: 'Waiting on a subagent', kind: 'think' },
  check_agent: { text: 'Checking an agent', kind: 'investigate' },
  send_to_agent: { text: 'Messaging an agent', kind: 'think' },
  answer_agent: { text: 'Answering an agent', kind: 'think' },
  interrupt_agent: { text: 'Interrupting an agent', kind: 'think' },
  list_agents: { text: 'Listing agents', kind: 'investigate' },
  list_hosts: { text: 'Listing computers', kind: 'investigate' },
  list_limits: { text: 'Reading usage limits', kind: 'investigate' },
  Monitor: { text: 'Monitoring', kind: 'investigate' },
  CronCreate: { text: 'Scheduling a wake-up', kind: 'think' },
  ScheduleWakeup: { text: 'Scheduling a wake-up', kind: 'think' },
  EnterPlanMode: { text: 'Planning', kind: 'think' },
  ExitPlanMode: { text: 'Finishing the plan', kind: 'think' },
  Workflow: { text: 'Running a workflow', kind: 'think' },
  ToolSearch: { text: 'Finding tools', kind: 'investigate' }
}

/** A tool name the table does not know, in words: CamelCase and snake_case
 *  split, the first word capitalized ("ListMcpResourcesTool" reads "list mcp
 *  resources tool" after "Using"). */
function humanizeToolName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase()
  return words || 'a tool'
}

/** Tools that write the disk, across all three harnesses (claude / codex /
 *  cursor) — the set that makes a session a candidate owner of a live
 *  disk change. */
const DISK_TOOLS = new Set([
  'Bash',
  'shell',
  'Shell',
  'Edit',
  'MultiEdit',
  'Write',
  'NotebookEdit',
  'apply_patch',
  'Delete'
])
/**
 * The paths a harness's own edit names, for a Work subagent's record (work/working.ts): Claude's Write, Edit,
 * MultiEdit and NotebookEdit by their path, Codex's `apply_patch` by each change's path, a deletion left out. Empty for
 * any other call. Pure, tested.
 */
export function editPaths(name: string, input: unknown): string[] {
  const at = (v: unknown, key: string): unknown => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined)
  if (name === 'Write' || name === 'Edit' || name === 'MultiEdit') return typeof at(input, 'file_path') === 'string' ? [at(input, 'file_path') as string] : []
  if (name === 'NotebookEdit') return typeof at(input, 'notebook_path') === 'string' ? [at(input, 'notebook_path') as string] : []
  if (name !== 'apply_patch' || !Array.isArray(input)) return []
  return input.flatMap((change) => {
    const kind = at(change, 'kind')
    const gone = kind === 'delete' || at(kind, 'type') === 'delete'
    return !gone && typeof at(change, 'path') === 'string' ? [at(change, 'path') as string] : []
  })
}

/** A write can flush moments after its tool result lands. */
const DISK_TOOL_GRACE_MS = 2_500

/** The boot's empty-thread sweep leaves anything younger than this. */
const EMPTY_THREAD_AGE_MS = 24 * 60 * 60 * 1000

/** Unanswered approvals deny themselves after this long. */
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000

/** A question askQuestions holds: its card, the call waiting on it if one is, and the answers that came while none was. */
type HeldQuestion = { requestId: string; key: string; waiter?: (answers: string[][] | null) => void; answers?: string[][] | null }
/** How far back the flip to away looks for cards still waiting (Store.unresolvedRequests). */
const AWAY_SWEEP_ROWS = 400
/** The rows a thread's open cards are looked for in first: its last turn's end is nearly always among them. */
const CARD_LOOK_ROWS = 16
const QUIET_AWAY_PREFIX = 'quietAway:'
type AwayDelivery = false | 'quiet' | 'normal'
/** The cards a thread's wait holds open, by request id (SessionRegistry.keepOpenCards). */
const OPEN_CARDS_PREFIX = 'openCards:'
/** A thread adopted into a batch after its first message: its batch block rides its next delivered message (batchContext.ts). */
const BATCH_OWED_PREFIX = 'batchContextOwed:'
/** A thread taken into a batch settled, for work it did before (batch.ts `joinEarlier`): its master never heard its last
 *  result, so it keeps its own unread mark (`unreported`) until its next turn begins, whose end the master does hear. */
const BATCH_UNREPORTED_PREFIX = 'batchUnreported:'
/** The threads `startWith` made whose first message is not on disk yet (`oweBrief`). */
const OWED_BRIEFS = 'startWith.owedBriefs'
/** The statuses that end a turn, or start the next: a question asked before one is no longer waited on (openQuestions). */
const TURN_OVER: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'watching', 'error', 'stopped', 'starting', 'queued'])
/** How many questions one unread message of his may settle (pointAtSteer): the questions of one batch, and no endless run should a driver never say the message was read. */
const POINTERS_PER_STEER = 3
/** A request's mark outlives the host's answer at most this long (interceptAway). */
const AWAY_DECIDE_GRACE_MS = 5_000

/** Each away notice's lead before its text: what the host did for the person. */
const AWAY_LEADS: Readonly<Record<AwayNotice['kind'], string>> = {
  decision: '',
  question: 'Decided without asking: ',
  allowed: 'Allowed while away: ',
  approval: 'Skipped while away: '
}

/**
 * The host's answers to a set of questions nobody is asked, and the words of
 * the "Decided without asking" row each one gets: a question takes its
 * recommended option, the first where none is marked (@shared/questions
 * recommendedOf); one with no option to take is answered with `words`, and
 * the thread decides for itself and notes it.
 */
function takenFor(questions: Extract<AgentEvent, { type: 'question-request' }>['questions'], words: string): { replies: string[][]; lines: string[] } {
  const replies: string[][] = []
  const lines: string[] = []
  for (const q of questions) {
    const taken = recommendedOf(q)
    replies.push(taken.length ? taken : [words])
    lines.push(taken.length ? decidedLine(q, taken) : questionLine([q]))
  }
  return { replies, lines }
}

/** A report drain that stood down for his Stop, a pause or a hold that came while it waited (`drainReports`). */
class DrainStood extends Error {
  constructor() {
    super('the drain stood down')
  }
}

/** The row of a thread that moved here stopped on a limit or a cut turn: no host resumes it across a move. */
export const MOVED_STOP_WORDS = 'Moved here while stopped, so it is not resumed by itself: Continue goes on'

/** A question as an away row names it: the first question's first line. */
const questionLine = (questions: { question: string }[]): string =>
  (questions[0]?.question ?? '').split(/\r?\n/).find((l) => l.trim())?.trim() ?? 'a question'

/**
 * The session registry: owns the session tree, the append-only event log,
 * live driver handles, and per-session subscriptions. The single write
 * path — everything user-visible flows through append().
 */
export function isPlaceholderTitle(meta: SessionMeta): boolean {
  return (Object.values(THREAD_TITLES) as string[]).includes(meta.title) ||
    meta.title === `${meta.provider} · ${meta.agentType}`
}

export interface Switched {
  from: string
  to: string
}
/** Where a thread's account comes from: the accounts service, set by the server. */
export interface AccountRouter {
  /** The account a thread's child should spend from at spawn, and the account its row should show.
   *  `fresh` ignores the thread's sticky account: the best pick for its model, as after a model change.
   *  `load` is the live load when the caller already has it (a whole-list refresh reads it once). */
  routeFor(meta: SessionMeta, pin: ResolvedPin | null, opts?: RouteOptions): { route: AccountRoute | null; current: string | null; vanished?: { pin?: string; sticky?: string } }
  /** A thread's error named a usage limit: move that thread to another account with room, or null. */
  failover(
    sessionId: string,
    info: { provider: AccountProvider; model: string | null; window: LimitWindow; account: string | null }
  ): Promise<Switched | null>
  /** The harness reported the account's own usage windows (Muse's `usage/changed`); absent on a service without the hook. */
  observeUsage?(provider: AccountProvider, account: string, windows: UsageWindow[]): void
  /** The provider refused the account until `resetsAt` (Muse's quota stop): keep it out of the picks until then. */
  observeQuota?(provider: AccountProvider, account: string, window: LimitWindow, resetsAt: number): void
  /** Whether an account other than `account` has room for the model now (eligible()); null when the host cannot say. */
  roomElsewhere?(provider: AccountProvider, model: string | null, account: string | null): boolean | null
  /** Whether the held account itself has room again. */
  hasRoom?(provider: AccountProvider, model: string | null, account: string | null): boolean
  /** When the account's cooldown for the model lifts, by the gateway's picture; null when unknown. */
  capLiftsAt?(provider: AccountProvider, model: string | null, account: string | null): number | null
  /** When the model has room again on some account, while every one is out; null when one has room or no end is known. */
  opensAt?(provider: AccountProvider, model: string | null): number | null
  /** `opensAt`, with when the host last read the usage behind it from the provider (null with no dated read). */
  opensRead?(provider: AccountProvider, model: string | null): { at: number; asOf: number | null } | null
  /** The window that keeps the model off the account now, by the picture; null with room or no picture. */
  spentWindow?(provider: AccountProvider, model: string | null, account: string | null): LimitWindow | null
  /** The plan an account is on ("Pro"), as its last usage read named it; null when unknown. */
  planOf?(provider: AccountProvider, account: string | null): string | null
  /** Room the host can vouch for on the account the thread's next turn spends from, by a read after `since`
   *  (AccountsService.roomRead); `ask` asks for that read while the answer is unknown. */
  roomRead?(meta: SessionMeta, pin: ResolvedPin | null, since: number, opts?: { ask?: boolean; sticky?: boolean; failed?: { window?: LimitWindow; quota?: boolean }; avoid?: string[] }): boolean | null
  /** The route `roomRead` vouched for (its account and service together), the one a host resume puts the thread on;
   *  null when none. */
  vouchedAccount?(meta: SessionMeta, pin: ResolvedPin | null, since: number, opts?: { failed?: { window?: LimitWindow; quota?: boolean }; avoid?: string[] }): HeldRoute | null
  /** Keep that route as a thread's while a host resume takes it on; null lets go. */
  holdRoute?(sessionId: string, route: HeldRoute | null): void
  /** The harness took a held resume's nudge: the held account takes the turn's first request whatever the picture says
   *  of it meanwhile; only the provider's own refusal moves it. */
  freezeHold?(sessionId: string): void
  /** Whether the held route (its very account and service) still has room; null when none is held. */
  holdOpen?(sessionId: string, model: string | null): boolean | null
  /** Codex could not set the account up (failureKind.ts `account_setup`): out of routing until it answers again.
   *  Answers whether this is the first word of it, owed one notice to him. */
  markBroken?(provider: AccountProvider, name: string, words: string): boolean
  /** What each model has room for now, and which accounts are out (`list_limits`). */
  limitsNow?(): { models: { provider: AccountProvider; model: string; room: boolean; opensAt: number | null }[]; out: { provider: AccountProvider; account: string; why: string; until: number | null }[] }
  /** Whether nothing will ever vouch for this stop's room (a Muse window with no reset, `live` sessions of its own up). */
  roomUnknowable?(meta: SessionMeta, pin: ResolvedPin | null, live: (account: string) => number, failed?: { window?: LimitWindow; quota?: boolean }): boolean
}
/** @deprecated use AccountRouter */
export type LimitFailover = AccountRouter
/** Whether two reads of a stop's limit say the same thing. */
const sameLimit = (a: NonNullable<Failure['limit']>, b: NonNullable<Failure['limit']>): boolean =>
  a.resetsAt === b.resetsAt && (a.asOf ?? null) === (b.asOf ?? null) && (a.room ?? null) === (b.room ?? null) && !!a.fallback === !!b.fallback && JSON.stringify(a.window) === JSON.stringify(b.window)
/** How long after the limited session settles before its tree continues: siblings that hit the same limit settle in this window. */
export const LIMIT_CONTINUE_DELAY_MS = 250
/** The settings rows behind `limits.settings` (src/shared/contract-limits.ts). */
export const LIMIT_RESUME_SETTING = 'limits.resume'
export const FABLE_FALLBACK_SETTING = 'limits.fableFallback'
export const FABLE_RETURN_SETTING = 'limits.fableReturn'
export const AGY_SWITCH_SETTING = 'limits.agySwitch'

/** The public http(s) urls a shell command reads with curl or wget — a
 *  research agent's page reads outside any fetch tool. Nothing else
 *  matches (git clone, bun install, gh api), and localhost or private
 *  hosts never board. */
export function shellReadUrls(command: string): string[] {
  if (!/(^|[\s;|&(`])(curl|wget)(\s|$)/.test(command)) return []
  const out: string[] = []
  for (const m of command.matchAll(/https?:\/\/[^\s'"`<>()\]]+/g)) {
    const url = m[0].replace(/[.,;:!?)]+$/, '')
    let host: string
    try {
      host = new URL(url).hostname
    } catch {
      continue
    }
    if (
      /^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|\[::1\]$)/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /\.(local|internal|localhost)$/.test(host) ||
      !host.includes('.')
    ) {
      continue
    }
    if (!out.includes(url)) out.push(url)
  }
  return out
}

/** How often `workspace.list` reads the checkouts' git configs again (`listWorkspacesFresh`). */
export const REPOS_FRESH_MS = 30_000
/** The longest a `workspace.list` waits for that read before it answers the rows it has. */
export const REPOS_WAIT_MS = 250

/** `owner/name` of a checkout's github.com origin, or null (no spawn). */
async function githubRepoOf(path: string): Promise<string | null> {
  const url = await originRemoteUrl(path)
  return url ? githubRepoFromRemote(url) : null
}

export { isSettleReport }

/** What a thread reads when the host restarted while its turn was over and it waited on its own background
 *  commands: they are gone, by name, and nothing of them will wake it. At most three are named. */
export function lostWatchNudge(lost: readonly string[], when: string | null): string {
  const named = lost.slice(0, 3).map((l) => `"${l.length > 120 ? `${l.slice(0, 119)}…` : l}"`)
  const more = lost.length - named.length
  const what = `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
  const at = when ? ` at ${when}` : ''
  return `<host-restarted>\nThe host restarted${at} while you were waiting on background work: ${what}. That work died with the restart, and nothing of it will wake you. Look at what it left (its log, its output files), start again what is still needed, and carry on from there. Do not restart completed work. If nothing is left to do, say so in one short line.\n</host-restarted>`
}

/** What a thread reads where its move ended the background jobs it watched, by name. */
export function endedJobsNudge(jobs: readonly string[], moved: boolean): string {
  const list = jobs.map((j) => `- ${j.length > 300 ? `${j.slice(0, 299)}…` : j}`).join('\n')
  return `<moved>\n${moved ? 'You were moved to this computer' : 'You were to move to another computer; the move did not go through and you are still here'}. Your background jobs ended with it, and nothing of them will wake you:\n${list}\nLook at what each left, start again here what is still needed, and carry on. If nothing is left to do, say so in one short line.\n</moved>`
}

/** A request at the provider this long with nothing back reads "Waiting for the provider" on the row. */
export const PROVIDER_WAIT_MS = 15_000
/** A turn at work: the only rows the provider wait is said on. */
/** A thread whose first brief his Stop dropped before it went: its first real turn still owes the first message's preamble. */
const isWorking = (status: SessionMeta['status'] | undefined): boolean => status === 'running' || status === 'starting'

/** The part of a thread's tune its harness's prompt is built from: a change here boots the harness again; a master's standing rules never do. */
const promptPart = (t: ThreadRules | null | undefined): string => JSON.stringify([t?.conduct ?? {}, t?.instructions?.trim() ?? ''])
/** At most one focus boot per thread in this window (focusBoot), kept on the host so a reload or a second window cannot double it. */
export const FOCUS_BOOT_EVERY_MS = 30_000
/** The row of a thread a restart cut whose model had no usage left: it was not booted into the refusal (`bootLimitStop`). */
export const BOOT_NO_ROOM_ROW = 'The host restarted mid-turn and the model has no usage left: not started again until it does'
/** Every foreign thread reference of one send resolves inside this, together. */
export const FOREIGN_REFS_BUDGET_MS = 15_000
/** How many threads an account re-pick writes before the loop gets a turn. */
export const REFRESH_SLICE = 100
const PROVIDER_TICK_MS = 5_000

/** What `session.list` narrows by: archived or not, one project, Work's threads alone (`scope: 'work'`, the Work column's archived list),
 *  or some threads and their families (`ids`, `familyRows`). */
/** `sisters`: a master's sister is listed too (docs/agents/sister.md); without it no list holds her. `trials`: the
 *  host's own read of model-test attempts too (modelTests/); never a client's. */
export type ListOptions = { archived?: boolean; ids?: readonly string[]; projectId?: string; scope?: 'work'; /** the threads that carry a job, in its folder or in a repo (`carriesJob`): Work search's */ job?: true; sisters?: true; trials?: true; sort?: boolean }

/** How long a thread's first message waits for Work's notice (a sign-in check reads kept state; 10 s at worst). */
const FIRST_NOTICE_MS = 3_000
/** A far master's host that did not answer a question's read is asked again after this, doubling (retryFarRuling). */
const FAR_RULE_RETRY_MS = 30_000
const FAR_RULE_RETRY_MAX_MS = 10 * 60_000
/** How long a create waits for the host that holds its master to take it in (joinFar). */
const FAR_JOIN_WAIT_MS = 5_000

/** What the first-output watchdog sends again when a turn comes back silent (`SendOpts.retry`): the input handed to
 *  the harness by the send that armed the timer, as it was prepared (held news, a stamp, a wrap included), kept by the
 *  driver with that timer alone (`DriverHandle.watched`). A message of his (`message`, with its files, forward mark and
 *  author) or a host continuation (`host`: Continue after Pause, a resume's nudge, a continue after a cut). `retried`:
 *  it is already the watchdog's one retry. A board order (`order`) is never sent again: its receipt says not delivered
 *  and the board offers the press again. */
type SilenceRetry = {
  kind: 'message' | 'host'
  text: string
  retried: boolean
  attachments?: Attachment[]
  ask?: boolean
  forward?: boolean
  by?: UserTextBy
  order?: boolean
  /** The bubble's receipt id (a steer's, or an order's row): the watchdog stamps that row. */
  steerId?: string
  /** The parked reports this input carried: owed again unless a send of it is delivered. */
  reports?: AgentReport[]
}

/** A send its harness has not answered yet, with the record it handed the timer (SessionRegistry.inFlight). */
type InFlightSend = { record?: SilenceRetry; claimed: boolean }

/** Whether a thread's wider window (`context1m`) carries to the model it moves to: a row with none takes its own, and
 *  the harness, booted again at that size, compacts as for any shrink. A model the catalog does not know keeps it. */
function keepsWiderWindow(provider: ProviderId, model: string): boolean {
  return !modelInfo(provider, model) || offersWiderWindow(provider, model)
}

/** What a plain thread is recorded with: a job, `'every'` (its repo's jobs, two or more), none, or `'reviewed'` (a reviewer or a thread under one). */
type PlainPick = WorkspaceMeta | 'every' | 'reviewed' | null
/** The jobs by name, as a thread is told of them ("Cosmic and Unify"); null for none. */
const namesOf = (jobs: readonly WorkspaceMeta[]): string | null => (jobs.length ? listed(jobs.map((job) => job.name)) : null)
/** A pick as the store keeps it (`session_job`); null: nothing to keep. */
const recordOf = (pick: PlainPick): string | null => (!pick || pick === 'reviewed' ? null : pick === 'every' ? EVERY_JOB : pick.id)

/** The setting that keeps what a thread's own worktree was made from, so a lost folder is made again (`ensureCwd`). */
const OWN_WORKTREE = 'thread-worktree:'

/** Told to a thread that moved in a folder of repos (plainFolder.ts): the folder is another computer's copy. */
const MOVED_FOLDER = "This thread moved to another computer. The folder is this computer's own copy: worktrees and files made on the other computer stayed there, and its pushed branches are on origin. Fetch in the repo you need and make its worktree here."

/** What a thread says at a Restore when a line the app hands it came while it was archived. */
export const KEPT_WHILE_ARCHIVED = 'Something came for this thread while it was archived. It goes in with the next turn.'

export class SessionRegistry {
  resourceHost?:()=>Promise<import('./work/resources/host').ResourceHost>
  private catalogListeners = new Set<(kind: 'workspaces' | 'projects') => void>()

  onCatalog(listener: (kind: 'workspaces' | 'projects') => void): () => void {
    this.catalogListeners.add(listener)
    return () => this.catalogListeners.delete(listener)
  }

  private notifyCatalog(kind: 'workspaces' | 'projects'): void {
    for (const listener of this.catalogListeners) listener(kind)
  }

  private workspaceDeleteListeners = new Set<(workspaceId: string) => void>()

  /** A workspace was deleted: what it owned elsewhere (its add-ons and skills) leaves with it. */
  onWorkspaceDeleted(listener: (workspaceId: string) => void): () => void {
    this.workspaceDeleteListeners.add(listener)
    return () => this.workspaceDeleteListeners.delete(listener)
  }

  setPinned(sessionId: string, pinned: boolean): void {
    const next = this.store.updateSession(sessionId, { pinned })
    if (!next) throw new Error(`unknown session: ${sessionId}`)
    this.notifyMeta(next)
  }

  /** The person saw these threads (CLAUDE.md "Read and unread: the host's
   *  mark"): each one's read mark moves up to its `at`, else to the row as
   *  it stands; clients hear the meta. Unknown ids are skipped (a thread
   *  deleted while a client's write was queued), never an error. */
  markRead(items: readonly { sessionId: string; at?: number; unreadVersion?: number }[]): void {
    for (const { sessionId, at, unreadVersion } of items) {
      const next = this.store.markSessionRead(sessionId, at, unreadVersion)
      this.noteRead(next ?? this.row(sessionId))
      if (next) this.notifyMeta(next, 'read')
    }
  }

  /** He cleared a Needs you on these threads by hand, or took it back (`undo`): the record moves on each
   *  thread's row and clients hear the meta. Nothing is answered, sent, retried or stopped here; the caller
   *  is checked in the server (needClear.ts). Unknown ids are skipped. */
  clearNeed(items: readonly ({ sessionId: string } & NeedClear)[], undo = false): void {
    for (const { sessionId, own, sends } of items) {
      const next = this.store.clearSessionNeed(sessionId, { own, sends }, undo)
      if (next) this.notifyMeta(next, 'read')
    }
  }

  /** A master he has read stays read through the app's own turns, unless he
   *  read it mid-turn of his own: that turn's end is still news. */
  private noteRead(s: SessionMeta | null | undefined): void {
    if (!s || !quietMaster(s) || (s.readAt ?? 0) < s.updatedAt) return
    if (this.turnBy.get(s.id) === 'person' && (s.status === 'running' || s.status === 'starting')) return
    this.readThrough.add(s.id)
  }

  /** Who started the thread's turn (quietWakes.ts). A turn from before this
   *  boot is read from its log rows; one longer than the read, from the last
   *  user row's author (a mark too many beats news missed). */
  turnStartedBy(sessionId: string): TurnBy {
    const kept = this.turnBy.get(sessionId)
    if (kept) return kept
    let by = turnByFromLog(this.store.lastEvents(sessionId, TURN_LOG_ROWS).map((r) => r.event))
    if (!by) {
      const last = this.store.recentUserTexts(sessionId, 1)[0]?.event
      by = last?.type === 'user-text' ? turnByOf(last.by) : 'app'
    }
    this.turnBy.set(sessionId, by)
    return by
  }

  /** A read master's write that is no news (an app-woken turn, a title, a
   *  status in between) moves its read mark along with it; needing him or a
   *  failure ends the carry, and so does his own message (quietWakes.ts). */
  private carryRead(s: SessionMeta): SessionMeta {
    if (!this.readThrough.has(s.id) || (s.readAt ?? 0) >= s.updatedAt) return s
    if (!quietMaster(s)) {
      this.readThrough.delete(s.id)
      return s
    }
    return this.store.markSessionRead(s.id) ?? s
  }

  /** Mark as unread: each thread reads unread until it is seen again. */
  markUnread(sessionIds: readonly string[], explicit = false): void {
    for (const id of sessionIds) {
      this.readThrough.delete(id)
      const next = this.store.markSessionUnread(id, explicit)
      if (next) this.notifyMeta(next, 'read')
    }
  }

  /**
   * A thread used these servers (servers/used.ts): its row says so, and its root's, which draws them. Answers the ones
   * that are new beside the root.
   */
  serversUsed(sessionId: string, uses: readonly ServerUse[]): string[] {
    const root = this.rootSessionOf(sessionId)
    const had = new Set((this.store.getSession(root)?.servers ?? []).map((u) => u.id))
    for (const id of new Set([sessionId, root])) {
      const prev = this.store.getSession(id)?.servers ?? []
      const next = usedAfter(prev, id === sessionId ? uses : uses.map((u) => ({ id: u.id, made: [] })))
      if (next === prev) continue
      this.store.setSessionServers(id, next)
      this.refreshOwnMeta([id])
    }
    return [...new Set(uses.map((u) => u.id))].filter((id) => !had.has(id))
  }

  private closed = false
  private handles = new Map<string, DriverHandle>()
  /** Approvals raised through requestApproval, per session: requestId →
   *  settle. Drivers with their own prompt loop (codex) keep theirs. */
  private pendingApprovals = new Map<string, Map<string, (allow: boolean, auto?: boolean) => void>>()
  /** Questions raised through askQuestions (the app bridge's ask_user_question), per session: requestId → settle.
   *  A driver's own questions stay with the driver; answerLive tries these first. */
  private heldQuestions = new Map<string, Map<string, HeldQuestion>>()
  /** The tool each of those approvals guards, by `<sessionId>\0<requestId>`: an add-on's card is allowed only by a person with admin (addons.ts mayAllow). */
  private pendingApprovalTools = new Map<string, string>()
  /** Those approvals Away denies rather than allows (ApprovalRequest.awayDenies), by the same key: the flip to away reads it (answerWaitingCards). */
  private pendingAwayDenies = new Set<string>()
  /** The code cards waiting (requestCode), by the same key: no Away, Full access or Allow answers one, only his code. */
  private codeCards = new Set<string>()
  /** A code he gave a card, held from giveCode to the card's waiter alone (never a row or a log). */
  private givenCodes = new Map<string, string>()
  private starting = new Map<string, Promise<DriverHandle>>()
  private subscribers = new Map<string, Set<SessionListener>>()
  private metaListeners = new Set<MetaListener>()
  /** Every persisted row of every session (the remote notifier). */
  private eventListeners = new Set<SessionListener>()
  private removedListeners = new Set<RemovedListener>()
  private movedListeners = new Set<MovedListener>()
  /** Per-session message queue: composed mid-turn, drained on idle. */
  private queues = new Map<string, QueuedMessage[]>()
  /** Threads whose create asked to queue (`queue: true`); a master's children queue by their row. */
  private queueOptIn = new Set<string>()
  /** The lines queued rows carry (scheduler.ts): what the rail and the strip read. */
  private queuedLines = new Map<string, QueuedLine>()
  /** wait_for_agent calls waiting for the person's next steer into the thread's turn (nextSteer). */
  private steerWaiters = new Map<string, Set<(steer: SteerHeard) => void>>()
  /** Threads whose open turn a question started (the composer's Ask) and nothing else has joined: its end arms no
   *  completed-turn pass, since a question changes nothing to check. */
  private askTurns = new Set<string>()
  /** Each thread's steers by id: the last state stamped, and whether the
   *  next turn's first output may stamp it received (a driver that does not
   *  confirm steers, or a steer still at sent when its turn settled). */
  private readonly steers = new Map<string, Map<string, { state: SteerState; fallback: boolean; pointed?: number; carried?: boolean; uncertain?: boolean }>>()
  /** The shell and subagent calls open in each thread's turn, for a steer to move aside (steerMove.ts). */
  private readonly callsInFlight = new CallsInFlight()
  /** The calls open in each turn, as an update's drain reads them (updateDrain.ts): a thread between two calls stands at a stopping point. */
  private readonly openCalls = new OpenCalls()
  /** A thread's working call ended with none left open. Set by the server (the drain's `callEnded`). */
  onCallEnded?: (sessionId: string) => void
  /** Threads an update's drain parked in this process, with the background commands that ended with each harness. */
  private readonly updateParked = new Map<string, string[]>()
  /** A steer sits unread behind a call still under the floor: the timer that moves the call when it gets there. */
  private readonly steerMoveTimers = new Map<string, NodeJS.Timeout>()
  /** Calls the harness is being asked to move right now, by call id: the answer every caller shares. */
  private readonly movingCalls = new Map<string, Promise<boolean>>()
  /** The steers each harness took: only its own unread ones move its calls, never those a harness before it left unread. */
  private readonly steersTaken = new WeakMap<DriverHandle, Set<string>>()
  /** A live steer's words and writer, by steer id, so a Stop that cancels it
   *  in the harness can send it again (stopSteer.ts), with its marks (a client's
   *  Ask, a forward); `seenAt` is the thread's output count when the model was
   *  shown it. Dropped once a turn that read it settles. */
  private readonly steerWords = new Map<string, { sessionId: string; text: string; by: UserTextBy; attachments?: Attachment[]; seenAt?: number; ask?: boolean; forward?: boolean; order?: boolean; orderId?: string }>()
  /** Each thread's assistant output so far (text and calls), a count: a steer read with none since is unanswered. */
  private readonly outputs = new Map<string, number>()
  /** Threads whose last Stop let the model answer a steer it had read: the next press stops. */
  private readonly letAnswer = new Set<string>()
  /** Steers a Stop's receipt has yet to answer for, and those it sent again (once each, ever). */
  private readonly receiptSteers = new Map<string, number>()
  private readonly replayed = new Set<string>()
  /** A person's Stop waiting on the harness's cancel receipt: the queue holds still until it lands. */
  private readonly awaitingReceipt = new Set<string>()
  /** Stops that sent a held steer again: their settle starts the echo window (isStopEcho). */
  private readonly stopAnswered = new Set<string>()
  /** Threads whose released /compact ended in an error: the next message queued there goes, once. */
  private readonly compactionFailed = new Set<string>()
  /** The one compaction record (docs/box.md "One compaction"): a /compact pressed (`compact`), sent straight to a
   *  thread at rest (`send`) or released from the queue (`drainQueue`), from its admission until its own turn settles
   *  or a Pause, Stop or teardown cuts it off. While it stands, or a /compact waits in the queue, any other /compact is
   *  that one and every send of words waits in the queue behind it. */
  private readonly compactions = new Set<string>()
  /** Steers queueAdd sent into a live turn, by the item id its answer gave: where each went (steerOutcome). */
  private readonly steerOutcomes = new Map<string, Promise<SteerOutcome>>()
  /** Threads being archived: torn down before the archived bit is written (setArchived). */
  private readonly archiving = new Set<string>()
  /** Threads being deleted: their tree's queues send nothing while the teardown runs. */
  private readonly deleting = new Set<string>()

  /** The thread or a thread above it is archived, or being archived or deleted: its queue sends nothing. */
  private tornDown(sessionId: string): boolean {
    for (let id: string | null | undefined = sessionId; id; id = this.row(id)?.parentId)
      if (this.archiving.has(id) || this.deleting.has(id) || this.row(id)?.archived) return true
    return false
  }
  /** When a person's Stop last reached the harness, and when that stopped turn settled (isStopEcho). */
  private readonly stopPressedAt = new Map<string, number>()
  private readonly stopSettledAt = new Map<string, number>()
  /** Masters the person stopped while they watched: idle for real (no slot) until the next turn starts. */
  private readonly stopWatching = new Set<string>()
  /** Stopped masters whose harness waits for a steer's cancel receipt before it goes (retireStoppedWatch, R4-S1). */
  private readonly retireAfterReceipt = new Set<string>()
  /** Threads whose next idle is an error: the message went unanswered twice. */
  private readonly silenceFailed = new Set<string>()
  /** A harness the first-output watchdog put down, while its process closes (retireSilent): the next one waits for it. */
  private readonly retiring = new Map<string, Promise<void>>()
  /** The send each thread's harness has not yet answered, with the record it handed the timer: the watchdog claims it
   *  when that record is the one it retries (recoverSilence), and its rejection by the close is then the retry's. */
  private readonly inFlight = new Map<string, Set<InFlightSend>>()
  /** The reports a queued watchdog retry carries (SilenceRetry.reports): its send delivers them, or they are owed again. */
  private readonly retryReports = new Map<string, AgentReport[]>()
  /** The gateway's open requests per thread, id → when it went out (providerRequest). */
  private readonly providerOpen = new Map<string, Map<number, number>>()
  private providerTicker: NodeJS.Timeout | null = null
  /** Each open turn whose sends were cut without an answer (noAnswer): how many in a row, after how long, whether the
   *  thread has its line, and what its master was told. */
  private readonly unanswered = new Map<string, { cuts: number; ms: number; told: boolean; master?: { id: string; line: string } }>()
  /** The agent ids a live wait_for_agent of each thread covers, with how many waits name each (setAwaiting). */
  private readonly awaiting = new Map<string, Map<string, number>>()
  /** Each thread's waits on its helpers in flight (holdWait), each with whether the turn that made it has ended
   *  under it: a wait over the bridge carries no abort, and can outlive its turn. */
  private readonly helperWaits = new Map<string, Set<HelperWait>>()
  /** A tool call held before it runs, per thread and per hold (computer/schedule.ts: "Waiting for another thread's turn on the Mac";
   *  Work's waiting.ts: "Waking the Windows VM"), newest last; setToolHold. */
  private readonly toolHolds = new Map<string, Map<ToolHoldSlot, string>>()
  /** One pull of a job host's link rows (remote/crossHostThreads.ts `serveLinks`): a marked start confirms its link through it. */
  private linkPull: ((host: string) => Promise<readonly { host: string }[] | null>) | null = null
  private linkHostName: (host: string) => string = (host) => host
  setLinkPull(pull: ((host: string) => Promise<readonly { host: string }[] | null>) | null, hostName?: (host: string) => string): void {
    this.linkPull = pull
    if (hostName) this.linkHostName = hostName
  }
  /** The shell commands each thread's open turn waits on, as rows of what it runs (runItems.ts). */
  private readonly runsInFlight = new RunsInFlight()
  /** The tasks of each thread that ended a short while ago (runItems.ts). */
  private readonly endedRuns = new EndedRuns()
  /** The open turns' commands that only wait, and the task ends that end them (waitEnd.ts). */
  private readonly waitEnds = new WaitEnds()
  /** The end of a background task's output, for the wait it ended; set by the host (runWiring.ts). */
  taskTail: ((sessionId: string, task: BackgroundTask) => Promise<string>) | null = null
  /** The task a harness started for a call, per thread: its id names the call's output file (DriverCtx.observeRun). */
  private readonly callTasks = new Map<string, Map<string, string>>()
  /** Where each thread's landing stands, as its line says it, and since when (mergeReview.ts; setLanding). */
  private readonly landings = new Map<string, { line: string; since: number }>()
  /** When each thread's wait on its agents began, kept across a wait_for_agent that timed out and was called again. */
  private readonly awaitSince = new Map<string, { since: number; endedAt: number | null }>()
  /** When a master's batch was last all done (batch.ts `passFloor`), set where the engine is wired. */
  passFloor: ((masterId: string) => number | null) | null = null
  /** One running item's life and the names of its logs, from the watch of its files (runWatch.ts); set by the host. */
  runLifeOf: ((sessionId: string, task: BackgroundTask | EndedTask) => { life?: RunLife; sources?: string[]; opens?: number } | null) | null = null
  /** A thread has something new to watch: the host keeps the watch's clock running (runWatch.ts `poke`). */
  runsMoved: (() => void) | null = null
  /** The thread scheduler: `after` and the running cap (CLAUDE.md "Master threads"). */
  readonly scheduler: ThreadScheduler
  /** One phase line per send in stalls.log (sendSpans.ts): where a slow send spent its time. */
  private readonly spans = new SendSpans({ write: recordSendSpan })
  /** The running cap and the memory floor (admission.ts). Set by the server; null runs uncapped. */
  admission: Pick<Admission, 'cap' | 'memoryLow'> | null = null
  /** Away from computer (away.ts). Set by the server; null is never away. */
  away: Pick<AwayService, 'on' | 'count'> | null = null
  /** The key of a thread's workspace as this host reads it now (workspaceKeys.ts, the window's rule). Set by the
   *  server; null names no workspace, and a thread with no workspace is never away. */
  awayKeyOf: (((thread: KeyThread) => string | undefined) & { sweep?: () => (thread: KeyThread) => string | undefined }) | null = null
  /** The zone his desktop said, or null (zone.ts `saidZone`). Set by the server; a thread's prompt names it. */
  saidZone: (() => string | null) | null = null
  /** Asked before a workspace is removed; what it answers runs once the workspace is gone (the server: Away's own
   *  record of a workspace that lived here alone is written off, away.ts `forget`). */
  workspaceGoing: ((workspaceId: string) => (() => void) | undefined) | null = null

  quietAway(id: string): boolean {
    // Without note_decision the provider’s own report is the only record.
    const thread = this.rowOf(id)
    if (!thread || !reachesAppTools(thread.provider)) return false
    // Follow local starters at delivery time. A batch already in flight
    // follows its master back to the original layout on the next turn.
    const seen = new Set<string>()
    let current: string | null | undefined = id
    while (current && !seen.has(current)) {
      const saved = this.store.getSetting(QUIET_AWAY_PREFIX + current)
      if (saved !== null) return saved === '1'
      seen.add(current)
      const meta: SessionMeta | null = this.rowOf(current)
      current = meta?.parentId ?? meta?.startedBy
    }
    return false
  }

  // An older phone or a host-generated message has no opinion. Keep the
  // thread's explicit choice through those sends and a host restart.
  setQuietAway(id: string, quiet?: boolean): void {
    if (quiet === undefined || !this.knows(id)) return
    const key = QUIET_AWAY_PREFIX + id
    const saved = this.store.getSetting(key)
    if (saved === (quiet ? '1' : '0')) return
    const meta = this.rowOf(id)
    const value = quiet ? '1' : meta?.parentId || meta?.startedBy ? '0' : null
    if (saved !== value) this.store.setSetting(key, value)
  }

  /** What each live harness was last told about away (awayPrompts.ts): its
   *  spawn's mechanics, a whisper, or a catch-up ahead of its next turn. A
   *  harness with no entry was told nothing, which reads as off. */
  private readonly awayToldAs = new Map<string, AwayDelivery>()
  /** Requests the host answers for an away person, per thread: their rows,
   *  their `waiting` and their resolved rows are never written. */
  private readonly deciding = new Map<string, Set<string>>()
  /** Threads with a card that still reaches him while others are decided (Full access: a question, a card Away denies): its `waiting` is written. */
  private readonly askingThrough = new Set<string>()
  /**
   * Whether a thread may ask the person, by the standing rules of the
   * master it obeys (masterRules.ts askOf: a batch thread, a sub-master, a
   * subagent under either or under the master itself): `never`, the rules'
   * default, and the host answers its questions as Away does, with no card
   * (interceptAway); `interview` and the card asks him. Null outside every
   * batch, and for a master kept on another host (its mirror here may be
   * behind a change of the setting): both ask as usual.
   */
  askSettingOf: (session: SessionMeta) => AskSetting | null = (session) => this.masterRules.askHeldHere(session)
  /** Questions a message answered, per thread (answerByMessage), until the driver's resolved row comes: that row is
   *  marked `via: 'message'`, and until then the question is taken, so nothing answers it twice. */
  private readonly answeredInMessage = new Map<string, Set<string>>()
  /** A count that moves whenever a message on its way into a thread's turn stops being that turn's: a new turn starts,
   *  he pauses the thread, or its harness is put down. A steer that lands in a later era settles no question (pointOpenCards). */
  private readonly steerEra = new Map<string, number>()
  /** The steers the person wrote as messages (never an Ask), by steer id, until each is read or fails: a question asked over one is his message's to settle (pointAtSteer). */
  private readonly hisSteers = new Set<string>()
  private queueListeners = new Set<QueueListener>()
  private draining = new Set<string>()
  /** The queue item each release took, until the driver's last check hands it over: saved at the head of the saved
   *  queue meanwhile, so a restart before the handoff finds it (`restoreOwedStarts` makes it the start owed). */
  private readonly handing = new Map<string, { item: QueuedMessage; back: boolean; handed: boolean; missed: boolean; was: SessionStatus | null }>()
  /** Subagent settle reports awaiting a busy parent — delivered straight
   *  to the harness on idle, ahead of the user queue, never through it. */
  private pendingReports = new Map<string, AgentReport[]>()
  /** Reports taken off the list for a send still on its way to the harness (queued at the cap, booting): on disk until it lands. */
  private claimedReports = new Map<string, AgentReport[]>()
  /** Those of the claimed whose text sits in the thread's held notices (a message of the person's will carry them). */
  private noticeReports = new Map<string, AgentReport[]>()
  /** Completed-turn pass state: armed at turn-complete, fired at idle. */
  private passPending = new Map<string, TurnPass>()
  private passActive = new Map<string, { pass: TurnPass; handed: boolean }>()
  /** Turns that emitted an error event (usage limit, execution failure) —
   *  such a turn is not a "completed turn", so the pass never runs on it.
   *  The status-level guard below misses these: drivers often emit the
   *  error event and still settle with status idle. */
  private erroredTurns = new Set<string>()
  /** Sessions the user just hit Stop on. Drivers report an interrupt as an
   *  error event ("turn ended: …"); while this flag is up that event is
   *  stamped stopped:true so a stop never reads as a failure. It survives
   *  the `running` a question's or an approval's cleanup emits (the CLI's
   *  result comes after it) and a `waiting`; it clears when the turn
   *  settles (idle, error, watching, stopped, done), on `starting`, and at
   *  the top of send(): a new turn is never the old stop. */
  private stopping = new Set<string>()
  /** Sessions the user hit Stop on while their harness was still booting
   *  (no handle to interrupt yet). When the handle lands it is disposed,
   *  the stopped row and idle are written, and nothing is sent. */
  private stopBooting = new Set<string>()
  /** Subagents a tree Stop ended: their settle reports nobody (the parent
   *  stopped with them). Cleared by their settle or their next send. */
  private quietSettles = new Set<string>()
  /** Who started each thread's turn, kept since this boot (quietWakes.ts); `turnStartedBy` reads the log for one older. */
  private turnBy = new Map<string, TurnBy>()
  /** Whether the person or a thread wrote to each thread since its last reported settle (quietWakes.ts
   *  quietWatchSettle). Unset since this boot reads as written, so a thread's first settle after a restart tells. */
  private writtenSince = new Map<string, boolean>()
  /** Root threads whose last settle was a quiet watch one: its report is parked, not a wake; if the watch ends with
   *  no turn, that end is told. */
  private quietWatches = new Set<string>()
  /** Threads found watching their own commands at this boot, with what each waited on: the boot resume's nudge
   *  says that work is gone (`lostWatchNudge`). */
  private lostWatches = new Map<string, string[]>()
  /** The origin a send or a resume gives the turn its status row is about to start. */
  private nextTurnBy = new Map<string, TurnBy>()
  /** Masters read since their last news: a write with no news in it keeps them read (`carryRead`). */
  private readThrough = new Set<string>()
  /** Threads told their account needs sign-in, and which account: one row per account, the harness's 401 wording dropped meanwhile. */
  private readonly signIns = new Map<string, string>()
  /** Sessions whose harness must reboot once the current turn settles —
   *  a tune saved mid-turn. Disposing a streaming handle mutes the turn
   *  (events drop, the thread wedges on "working"), so the drop waits
   *  for the settling status event. */
  private pendingReboot = new Set<string>()
  /** The reboots one kind of thread owes (`kindRearm`), kept apart from every other reason's: a fresh spawn that heard
   *  its job's home clears its own kind mark and no other (a tune or his rules saved during the boot still stand). */
  private kindReboot = new Set<string>()
  /** Handles that sat through a pin or an unpin mid-turn (setMaster): put
   *  down at the next turn start, but never while the thread's own
   *  background tasks live on that process. Until then the notice in the
   *  conversation and the rules asked at each call carry the change. */
  private pinMoved = new Set<string>()
  /** Disk-writing tool calls in flight per session (callId → closedAt,
   *  null while open). The live change stream asks which watching session
   *  was actually writing when a file changed — ownership at the source,
   *  instead of broadcasting every edit to every session in the cwd. */
  private diskToolCalls = new Map<string, Map<string, number | null>>()
  /** A Work subagent's own edits in flight, by thread and call id: the paths each names, told once its result lands clean. */
  private editCalls = new Map<string, Map<string, string[]>>()
  /** Hears a harness's own edit that landed (a non-error result), with its paths; set by Work for its subagents' record (work/working.ts). */
  harnessEdited: ((sessionId: string, paths: string[]) => void) | null = null
  private lastActivity = new Map<string, number>()
  /** "Where it's at" per working thread ("Editing PromptBar.tsx") —
   *  transient by design: server memory only, cleared when the turn
   *  settles, attached to every meta push for the tab strip. */
  private activities = new Map<string, Activity>()
  /** Each session's live phase (a non-null `phase` event), until a null
   *  phase or a settle: a `starting` or `running` appended meanwhile keeps
   *  its words as the activity instead of writing Thinking, and a phase
   *  that landed on an idle row (the eager boot's cold spawn) surfaces at
   *  the send. */
  /** Each thread's phase, with when it began (`at`: a sleep's line counts from it). */
  private phases = new Map<string, Extract<AgentEvent, { type: 'phase' }> & { at?: number }>()
  /** Threads with a compaction open: its start came and no outcome or
   *  settle since. The activity reads COMPACTING_WORDS meanwhile, through
   *  a mid-compaction `running` and past the provider-wait threshold. */
  private compacting = new Set<string>()
  /** When each thread's compactions finished this turn, for the thrash
   *  guard (src/shared/contextThrash.ts): a window that refills to its limit
   *  on every request compacts again and again and makes no progress. */
  private compactionTimes = new Map<string, number[]>()
  /** The first context reading after each harness boot: about the size of
   *  the fixed overhead (instructions, tools, the first message), which the
   *  thrash row names. */
  private firstContexts = new Map<string, { tokens: number; window: number | null }>()
  /** Turns the thrash guard is ending, and the error row their settle writes. */
  private thrashing = new Map<string, string>()
  /** What a watching thread waits on (background task and cron
   *  descriptions from the driver's background-tasks event) — transient
   *  like activities; decorate() turns it into the "Waiting on …" line. */
  private watching = new Map<string, BackgroundTask[]>()
  /** When each watching thread's current watching stretch began: set when
   *  a status moves the row INTO watching, gone on any other status. */
  private watchingSince = new Map<string, number>()
  /** Watching threads whose quiet harness the sweep put down (sweepIdle): the row stays watching, the liveness
   *  sweep leaves it be, and the wake (a report, a status line, his message) resumes it past the cap. */
  readonly parked = new Set<string>()
  /** Per-session derived folds (task tally, goal, trailing error) — the
   *  persisted session_folds rows, loaded once at construction and kept
   *  current by append(). list() reads these and never the event log. */
  private folds = new Map<string, FoldRow>()
  /** Sessions whose in-memory fold is ahead of its stored row: most rows
   *  move only the watermark, so the write waits for the next row that
   *  moves an output or the timer instead of committing once per row. */
  private foldDirty = new Set<string>()
  private foldTimer: ReturnType<typeof setTimeout> | null = null
  /** The richer in-memory task fold (list, call bookkeeping, turn state)
   *  that the tally is emitted from. Not persisted: seeded from the log
   *  the first time a session is appended to in this process, then kept
   *  live event by event. A warm entry means append() owns that
   *  session's fold row. */
  private todoFolds = new Map<string, TodoFold>()
  /** Live context footprint per thread, straight off each harness stream;
   *  rides every meta push so all rings stay current without any thread
   *  being subscribed. Seeded from the session rows at boot and written
   *  back on every reading, so a relaunch starts from the last one. */
  private liveContexts = new Map<string, { tokens: number; window: number | null }>()
  /** create()-with-goal: applied on the kickoff send, ahead of the
   *  message, so the goal precedes the work on both providers. */
  private pendingGoals = new Map<string, string>()
  /** threads titled by slicing their first message, awaiting a real title:
   *  sessionId → the placeholder (to detect a user rename) + the message */
  private pendingTitles = new Map<string, { placeholder: string; text: string }>()
  /** research boards: fetches (and single-url shell reads) awaiting a
   *  title from their result (key = the boarded event's callId), and per
   *  root the boarded queries/urls → their row, so repeats never bloat the
   *  root's log and a citation of a fetched url lands on the fetch's row.
   *  In memory only: after a restart dedupe starts over. */
  private researchFetches = new Map<
    string,
    { rootId: string; url: string; agentId: string; agentLabel: string }
  >()
  private researchSeen = new Map<string, Map<string, { callId: string; claimed: boolean }>>()
  private sweepTimer: ReturnType<typeof setInterval> | null = null

  /** Undo checkpoints; armed at every harness send so the baseline is
   *  snapshotted before the provider can write. Set by the server. */
  checkpoints: (Pick<RepoCheckpoints, 'ensure'> & Partial<Pick<RepoCheckpoints, 'opened' | 'edge' | 'beforeWrite'>>) | null = null
  /** The baseline snapshot in flight per session (armBaseline). A send
   *  never waits on it; the harness's first write does (awaitBaseline). */
  private baselines = new Map<string, Promise<void>>()
  /** Chooses each thread's Aliax account and moves a thread when its error
   *  names a usage limit. Set by the server; null sends unscoped and leaves
   *  such errors to the Continue button. */
  limits: AccountRouter | null = null
  /** Whether an account is on file for a provider; null when the host cannot say (no snapshot yet). Set by the server. */
  accountKnown: ((provider: AccountProvider, name: string) => boolean | null) | null = null
  /** agy refused an Antigravity thread's Google account (its row's name): the account reads signed out from now on. */
  agySignedOut: ((account: string) => void) | null = null
  /** The gateway's last refusal per thread (a 401, a 429), read once by the failure classifier while fresh. */
  private refusals = new Map<string, GatewayRefusal & { ts: number }>()
  /** When each thread last booted on focus (focusBoot), and the threads whose handle came from one, for the send's span. */
  private readonly focusBoots = new Map<string, number>()
  private readonly focusBooted = new Set<string>()
  /** How each handle came up (`warm`, `cold`), until the first send after its boot reports it. */
  private readonly bootedAs = new Map<string, string>()
  /** Opens the upstream socket a thread's next request will ride (preconnect.ts). Set by the server; null does nothing. */
  preconnect: ((provider: string, account: string | null) => void) | null = null
  /** Sessions whose turn a usage limit cut off, until they continue: the
   *  pending switch continues the root tree once the session settles. */
  private limited = new Map<string, { switching: Promise<void> }>()
  /** What each live handle was spawned with (model, effort, pin): a turn
   *  start on a handle whose thread moved since boots fresh (staleHandle). */
  private spawnedWith = new Map<string, { model: string | null; reasoning: SessionMeta['reasoning'] | null; pin: string | null; narrowed: string }>()
  /** Threads a usage cap stopped with no other account left for their
   *  model: report and batch wakes park instead of spending a turn on the
   *  cap, until a model or account change, a continue, the person's own
   *  message or the cooldown's lift (the timer, when the gateway knows it). */
  private capHolds = new Map<string, ReturnType<typeof setTimeout> | null>()
  /** Threads told their account left this host, and which: one notice row per account per thread. */
  private accountsGone = new Map<string, string>()
  /** What the host did about a thread's limit before its resume (a switch of account), for the nudge's reason. */
  private limitReasons = new Map<string, string>()
  /** The clock of `restampLimits`. */
  private limitStamps: ReturnType<typeof setInterval> | null = null
  private readonly resumeEnded = new Set<(sessionId: string) => void>()
  /** How many failures each thread has had this run: a continue settles the one it was sent for. */
  private failureGen = new Map<string, number>()
  /** The host's own resumes after a usage limit or a cut turn (limitResume.ts). */
  readonly resumer: LimitResumer
  /** The resumer's clock; a test moves it. */
  limitClock: () => number = () => Date.now()
  /** The waits between host resumes, in the rule's place: a proof's seam (`TEMP_CODE_LIMIT_WAITS_MS`). */
  limitWaits: readonly number[] | undefined

  /** Each thread's working notes (threadNotes.ts): notes.md beside its
   *  attachments, mirrored in the store. The dir resolves through
   *  attachmentDir once the server set its context; before that (unit
   *  tests) the mirror alone holds them. */
  readonly notes: ThreadNotes
  /** Each master's standing rules for its batch (masterRules.ts): who obeys which, and how an edit reaches a thread. */
  readonly masterRules: MasterRules
  /** His playbook page, everywhere and per workspace (playbook/pages.ts): under every master's rules, read by every top master. */
  readonly playbook: PlaybookPages
  /** Lines from the app to the harness outside any user message, waiting
   *  for the next message when no turn was live to take them (whisper). */
  private notices = new Map<string, string[]>()
  /** What his lowest effort did to a start, by the thread it made: the starter's answer says it (`floorNoteOf`). */
  private readonly floorNotes = new Map<string, string>()
  /** Threads reminded to write notes in the current context window. */
  private notesReminded = new Set<string>()
  /** The running turn committed or merged / called update_notes. */
  private turnCommitted = new Set<string>()
  /** Turns that did work (an edit, a shell command, a commit): only such a turn arms the completed-turn pass, so a
   *  plain answer starts nothing. The host reads what the turn did, never his words. */
  private turnWorked = new Set<string>()
  /** This turn's edit and commit calls whose results are still to come: a clean result is the turn's work. */
  private readonly workCalls = new Map<string, Set<string>>()
  /** A completed plan's file as the open turn found it (null: none to read): a turn that leaves it otherwise reopens it. */
  private readonly planAtTurnStart = new Map<string, string | null>()
  private turnNoted = new Set<string>()
  /** The running turn called post_status; and each top master's replies since its last post (STATUS_QUIET_LINE). */
  private turnPosted = new Set<string>()
  private readonly quietReplies = new QuietReplies()
  /** A turn ended with a commit and no notes update: a reminder turn is owed. */
  private notesDue = new Set<string>()
  /** One reminder turn per user turn: a model that ignores it is not nagged. */
  private notesReminderSent = new Set<string>()
  /** When each thread last wrote its notes with update_notes, and when it was
   *  last reminded to: a reminder re-arms only after NOTES_REARM_MS of both,
   *  so a window that compacts on every request is reminded once, not once
   *  per compaction (the update_notes loop). */
  private lastNotesAt = new Map<string, number>()
  private lastNotesReminderAt = new Map<string, number>()
  /** update_notes calls in a row with no other tool call or real input
   *  between (notesStreak): past NOTES_STREAK_LIMIT the tool refuses. */
  private notesStreaks = new Map<string, number>()
  /** note_decision texts already rowed this away stretch, per thread: the
   *  same decision twice is one row. Cleared when away flips. */
  private notedDecisions = new Map<string, Set<string>>()

  constructor(private store: Store) {
    setPlainFolders((id) => this.plainFolderOf(id))
    // The kind as it is now, for the harnesses (work/oneKind.ts): this host's rows and his switch.
    setOneKindSource({
      kind: (id) => this.kindLive(id),
      // his own plain thread in a repo that has its job's things now (work/scope.ts `plainJobNow`): the job's name
      plainJob: (id) => this.plainNameOf(store.getSession(id)),
      // A subagent reads its root's text: walk up through threads that are the kind now (none while his switch is off).
      instructions: (id) => {
        for (let at: string | null | undefined = id, hops = 0; at && hops < 32 && this.kindLive(at); at = store.getSession(at)?.parentId, hops++) {
          const text = store.oneKindInstructions?.(at)
          if (text) return text
        }
        return null
      }
    })
    this.masterArchive = new MasterArchive(store, {
      get: id => this.get(id),
      children: id => this.batchChildren(id),
      owed: id => this.resumesItself(id) || this.owesStart(id) || this.kickoffs.has(id) || !!this.queues.get(id)?.length,
      flip: (id, archived, dormant) => this.flipArchive(id, archived, dormant),
      guard: (id, active) => { if (active) this.archiving.add(id); else this.archiving.delete(id) }
    })
    this.playbook = new PlaybookPages({
      getSetting: (key) => store.getSetting(key),
      setSetting: (key, value) => store.setSetting(key, value),
      setSynced: (key, value) => this.setSyncedSetting(key, value),
      workspaceOf: (s) => this.workspaceIdOf(s),
      isWork: (s) => sessionScopeOf(s) === 'work'
    })
    this.masterRules = new MasterRules({
      pageBase: (master) => this.playbook.base(master),
      getSession: (id) => store.getSession(id),
      getSetting: (key) => store.getSetting(key),
      setSetting: (key, value) => store.setSetting(key, value),
      batchChildren: (masterId) => this.batchChildren(masterId),
      hasUserText: (id) => store.hasUserText(id),
      live: () =>
        [...this.handles.keys()].filter((id) => isWorking(store.getSession(id)?.status)),
      childrenOf: (id) => store.childrenOf(id),
      askMoved: (ids) => this.recheckAsks(ids),
      whisperLive: (id, text) => this.whisperLive(id, text)
    })
    this.notes = new ThreadNotes(store, (sessionId) => {
      try {
        return attachmentDir(sessionId)
      } catch {
        return null
      }
    })
    this.notes.onChange((sessionId, doc, source, previous) => {
      // Each change of the status line is kept as its own timed row: a thread's status history.
      const line = statusChange(previous, doc.text)
      const row = line !== null ? this.row(sessionId) : null
      // The summary he asked for (postSummary): its row carries what it stands for.
      const span = row && line && source === 'tool' ? this.summarySpans.get(sessionId) : undefined
      if (span) this.summarySpans.delete(sessionId)
      // A line from an edit no tool refused (his panel, the file) is held to the cap at a word; the notes keep it whole.
      if (row && line !== null) this.append(sessionId, { type: 'status-update', line: fitLine(line, STATUS_MAX_CHARS), ...(span ? { summary: span } : {}) })
      if (source !== 'tool') return
      if (row && line) this.masterPosted(row, line, !!span)
      this.turnNoted.add(sessionId)
      this.lastNotesAt.set(sessionId, Date.now())
    })
    for (const fold of store.listFolds()) this.folds.set(fold.sessionId, fold)
    // Reports parked for a thread outlive a restart: a held master resumes with all of them.
    for (const parked of store.listParkedReports()) this.pendingReports.set(parked.sessionId, parked.reports as AgentReport[])
    this.resumer = new LimitResumer(store, this.resumerHost(), { now: () => this.limitClock(), waits: () => this.limitWaits })
    // A restart forgets the holds: a thread still stopped on a cap with no room parks its wakes again.
    for (const stop of this.resumer.list()) {
      if (stop.why === 'limit' && this.folds.get(stop.sessionId)?.failure?.roomElsewhere === false) this.capHolds.set(stop.sessionId, null)
    }
    // The index follows every row the store writes (sessionIndex.ts); a
    // stale one (a version bump) is read again on its next use.
    store.observeSessionRows((change) => {
      if ('row' in change && change.row === null) this.roots.clear()
      const cache = this.indexCache
      if (cache && cache.version === this.store.sessionsVersion) applyRowChange(cache.index, change)
    })
    for (const s of this.indexOf().byId.values()) {
      if (s.context) this.liveContexts.set(s.id, s.context)
      if (quietMaster(s) && (s.readAt ?? 0) >= s.updatedAt) this.readThrough.add(s.id)
    }
    this.scheduler = new ThreadScheduler({
      session: (id) => this.indexOf().byId.get(id) ?? null,
      queued: () => [...this.indexOf().queued.values()],
      hasUserText: (id) => this.store.hasUserText(id),
      startQueued: (id) => this.startQueued(id),
      setQueuedLine: (id, line) => {
        if (line === null) this.queuedLines.delete(id)
        else this.queuedLines.set(id, line)
        const meta = this.store.getSession(id)
        if (meta) this.notifyMeta(meta)
      },
      // Open, or stopped on a red end step: what the batch above and a successor read too (Batches.unfinished).
      batchOpen: (id) => batches()?.unfinished(id) ?? false,
      // An attempt holds a slot as any thread does: its end frees one for the queue (modelTests/fence.ts).
      onMeta: (l) => this.onMeta(l, { trials: true }),
      trialHold: (id) => isTrial(id) && trialHolds(id, { realQueued: this.realQueued(), free: (this.admission?.cap() ?? Number.POSITIVE_INFINITY) - this.liveIds().size, memoryLow: this.admission?.memoryLow() ?? false, liveHelpers: (attempt) => this.liveTrialHelpers(attempt) }, this.indexOf().byId.get(id)?.parentId ?? null),
      onRemoved: (l) => this.onRemoved(l),
      liveIds: () => this.liveIds(),
      blocked: () => this.blockedOnHelpers(),
      stuck: () => this.stuckOnHelpers(),
      awaited: () => this.awaitedNow(),
      cap: () => this.admission?.cap() ?? Number.POSITIVE_INFINITY,
      reclaimIdle: (n) => this.reclaimIdle(n),
      parked: (id) => this.parked.has(id),
      // A queued thread of a tree he paused is no candidate until his Resume of the tree: the pause read where it decides.
      heldBack: (id) => this.restartRefusal(id) !== null,
      jobWait: (id) => this.jobWait(id)?.line ?? null,
      // A thread another host started here waits in line at that host's cap on this one (crossHostThreads.ts `callerCap`).
      callerCap: (id) => this.callerCap?.(id) ?? null,
      memoryLow: () => this.admission?.memoryLow() ?? false,
      log: (line) => console.log(line)
    })
    this.scheduler.attach()
    this.restoreOwedStarts()
  }

  // ── the queue: `after` ───────────────────────────────────────────────

  /** Did the thread's create ask to queue, or does its master make it? */
  private wantsQueue(meta: SessionMeta): boolean {
    return this.queueOptIn.has(meta.id) || !!meta.masterId
  }

  /** Every id holding a running slot (admission.ts): a live harness, or a row in a live status. */
  liveIds(): Set<string> {
    // Slots are counted by handle: every harness up or booting, whatever its
    // row says; a running or watching row with no harness (a zombie the
    // sweep has not reached, a master Stop idled) holds none. No table read.
    // A sister holds no running slot: she answers beside the batch, never in its line (docs/agents/sister.md).
    return new Set<string>([...this.handles.keys(), ...this.starting.keys()].filter((id) => !this.store.sisterOf(id)))
  }

  /**
   * A wait_for_agent of this thread begins. While it lasts the thread does nothing but wait on its helpers, so it
   * holds no running slot (scheduler.ts `slots`) and the queue takes the one it had; its harness stays. `back` asks
   * for a slot again once the wait has its answer and resolves when the scheduler gives one, ahead of everything
   * queued (`retake`); `release` ends the hold whatever its state (a message, the turn's end), counting the thread
   * again at once.
   */
  holdWait(parentId: string): { back(): Promise<void>; release(): void } {
    const wait: HelperWait = { stale: false, back: null }
    let set = this.helperWaits.get(parentId)
    if (!set) this.helperWaits.set(parentId, (set = new Set()))
    set.add(wait)
    this.scheduler.schedule()
    const drop = (): boolean => {
      const held = this.helperWaits.get(parentId)
      if (!held?.delete(wait)) return false
      if (held.size === 0) this.helperWaits.delete(parentId)
      return true
    }
    return {
      back: () => {
        // Still counted (a command of its own runs, another wait holds it, the turn ended under this one): no slot to take.
        const others = [...(this.helperWaits.get(parentId) ?? [])].some((w) => w !== wait && !w.stale && !w.back)
        if (wait.stale || others || !this.blockedOnHelpers().has(parentId)) {
          if (drop()) this.scheduler.schedule()
          return Promise.resolve()
        }
        return new Promise<void>((resolve) => {
          // Given in the call: its line never said it waited, so nothing to push.
          let asked = false
          const cancel = this.scheduler.retake(parentId, () => {
            wait.back = null
            drop()
            resolve()
            if (asked) this.pushRow(parentId)
          })
          asked = true
          // Given at once: nothing to cancel and no line to show.
          if (!this.helperWaits.get(parentId)?.has(wait)) return
          wait.back = () => {
            cancel()
            resolve()
          }
          this.pushRow(parentId)
        })
      },
      release: () => {
        const waiting = wait.back
        wait.back = null
        waiting?.()
        if (drop()) this.scheduler.schedule()
        if (waiting) this.pushRow(parentId)
      }
    }
  }

  /** Push a thread's row again: its line changed with nothing written. */
  private pushRow(sessionId: string): void {
    const meta = this.row(sessionId)
    if (meta) this.notifyMeta(meta)
  }

  /**
   * The threads blocked on their own helpers now: a wait of the open turn in flight (or its answer waiting for a
   * slot), the row running, and nothing of the thread's own at work under it (a shell command of the turn, a
   * background task in its harness).
   */
  blockedOnHelpers(): Set<string> {
    const out = new Set<string>()
    const index = this.indexOf()
    const now = Date.now()
    for (const [id, waits] of this.helperWaits) {
      if (index.byId.get(id)?.status !== 'running') continue
      if (![...waits].some((w) => !w.stale)) continue
      if (this.watching.get(id)?.length || this.runsInFlight.items(id, now, 0).length) continue
      out.add(id)
    }
    return out
  }

  /** How many of the agents a thread's wait names are queued, as its line last said it (`queuedMoved`). */
  private readonly awaitQueued = new Map<string, number>()

  /** Did the count of queued agents a thread's wait names move since its line last said it? Keeps the new count. */
  private queuedMoved(parentId: string): boolean {
    const rows = this.indexOf().byId
    const ids = this.awaiting.get(parentId)
    const n = ids ? [...ids.keys()].filter((id) => rows.get(id)?.status === 'queued').length : 0
    const was = this.awaitQueued.get(parentId) ?? 0
    // A count of 0 is kept as no entry: a thread that ever waited holds nothing here after.
    if (n === 0) this.awaitQueued.delete(parentId)
    else this.awaitQueued.set(parentId, n)
    return was !== n
  }

  /**
   * Of the threads blocked on their helpers, those whose wait cannot return now (the scheduler's `stuck`): every agent
   * it names is a row here and none can still run: each settled or halted (paused, or queued behind a tree he paused
   * or a sibling paused), at least one halted. An agent
   * this host does not hold (another host's) may still answer, so a wait naming one is never stuck.
   */
  stuckOnHelpers(): Set<string> {
    const out = new Set<string>()
    const index = this.indexOf()
    const halted = (id: string): boolean => {
      const meta = index.byId.get(id)
      if (!meta) return false
      if (meta.status === 'paused') return true
      if (meta.status !== 'queued') return false
      if (this.restartRefusal(id) !== null) return true
      const after = this.scheduler.afterState(meta)
      return !after.met && after.why === 'paused'
    }
    // Settled: it reported already, so an `all` wait waits on it no more; an `any` wait it settled has returned.
    const settled = (id: string): boolean => {
      const meta = index.byId.get(id)
      return !!meta && (meta.archived || meta.status === 'idle' || meta.status === 'done' || meta.status === 'error' || meta.status === 'stopped')
    }
    for (const id of this.blockedOnHelpers()) {
      const ids = [...(this.awaiting.get(id)?.keys() ?? [])]
      if (ids.some(halted) && ids.every((t) => halted(t) || settled(t))) out.add(id)
    }
    return out
  }

  /** Is the thread's wait over and its answer held for a slot (holdWait `back`)? */
  private waitsForSlot(sessionId: string): boolean {
    for (const wait of this.helperWaits.get(sessionId) ?? []) if (wait.back) return true
    return false
  }

  /** The ids a wait in flight of a running thread names: its queued ones start before the rest (scheduler.ts `helper`). */
  awaitedNow(): Set<string> {
    const out = new Set<string>()
    const index = this.indexOf()
    for (const [parentId, ids] of this.awaiting) {
      if (index.byId.get(parentId)?.status !== 'running') continue
      for (const id of ids.keys()) out.add(id)
    }
    return out
  }

  /** How long a thread sits idle before its harness may give its slot to the queue. */
  reclaimGraceMs = RECLAIM_GRACE_MS

  /** Put down up to `n` idle harnesses, longest idle first, so queued
   *  threads get their slots (scheduler.ts); what the idle sweep does after
   *  ten minutes, sooner because someone waits. A thread with anything
   *  still coming at its idle (the turn pass, queued messages, reports, a
   *  drain) or still at work in the harness (a task, a command below it)
   *  keeps its harness; one idle under the grace is counted in `nextAt`. */
  reclaimIdle(n: number, now = Date.now()): { freed: number; nextAt: number | null } {
    const ready: { id: string; last: number }[] = []
    let nextAt: number | null = null
    const look: { handle: DriverHandle; pid: number; last: number }[] = []
    const index = this.indexOf()
    for (const [id, handle] of this.handles) {
      // A continue in flight (its harness booted, its nudge preparing) reads idle and is busy all the same.
      if (index.byId.get(id)?.status !== 'idle' || this.holdsHarness(id)) continue
      const last = this.lastActivity.get(id) ?? 0
      // Looked at from the grace's start, so a harness with nothing below it goes the moment the grace is up.
      const pid = now - last < WORK_HOLD_MS ? (handle.pid?.() ?? null) : null
      const seen = this.belowIdle.get(handle)
      const work = pid !== null && (seen?.last !== last || seen.work)
      const lookAgainAt = seen?.last === last ? seen.at + WORK_LOOK_EVERY_MS : now
      if (work && now >= lookAgainAt) look.push({ handle, pid: pid!, last })
      if (now - last < this.reclaimGraceMs) {
        nextAt = Math.min(nextAt ?? Infinity, last + this.reclaimGraceMs)
        continue
      }
      if (work) {
        // A look that is due runs the queue again when it is in.
        if (now < lookAgainAt) nextAt = Math.min(nextAt ?? Infinity, lookAgainAt)
        continue
      }
      ready.push({ id, last })
    }
    if (look.length) this.lookBelow(look)
    ready.sort((a, b) => a.last - b.last)
    const picked = ready.slice(0, n)
    for (const { id } of picked) {
      const handle = this.handles.get(id)
      this.handles.delete(id)
      void handle?.dispose().catch(() => {})
    }
    return { freed: picked.length, nextAt: picked.length < n ? nextAt : null }
  }

  /** What the last look showed below an idle harness, for the idle stretch that began at `last` (reclaimIdle). */
  private readonly belowIdle = new WeakMap<DriverHandle, { last: number; at: number; work: boolean }>()
  private lookingBelow = false

  /** Look once for commands the agents left below these idle harnesses, then run the queue. A failed scan shows none,
   *  as for the sweep. */
  private lookBelow(idle: { handle: DriverHandle; pid: number; last: number }[]): void {
    if (this.lookingBelow) return
    this.lookingBelow = true
    void this.idleScan(0)
      .catch(() => null)
      .then((scan) => {
        this.lookingBelow = false
        if (this.closed) return
        const at = Date.now()
        for (const { handle, pid, last } of idle) this.belowIdle.set(handle, { last, at, work: scan !== null && workUnder(scan, pid) })
        this.scheduler.schedule()
      })
  }

  /** Live harnesses by provider and the app version each started on (`setSessionAppVersion`), for the Doctor's "threads still on". */
  liveAppVersions(): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {}
    for (const id of this.handles.keys()) {
      const stamp = this.store.sessionAppVersion(id)
      if (!stamp?.version) continue
      const byVersion = (out[stamp.provider] ??= {})
      byVersion[stamp.version] = (byVersion[stamp.version] ?? 0) + 1
    }
    return out
  }

  /** The threads with a live harness of this provider that cannot be put down now: mid-turn, booting, or with
   *  something still coming at their idle (K2's Windows rule, drivers/heldUpdate.ts). */
  appBusy(provider: string): string[] {
    const ids = new Set([...this.handles.keys(), ...this.starting.keys()])
    return [...ids].filter((id) => this.store.getSession(id)?.provider === provider && !this.restingHarness(id))
  }

  /** Put down the harnesses of this provider's threads at rest, and of `paused` whatever they hold (a Windows update
   *  cannot replace a binary a process holds). Each boots again at its next message. Returns the ids put down. */
  putDownApp(provider: string, paused: readonly string[] = []): string[] {
    const down: string[] = []
    for (const [id, handle] of this.handles) {
      if (this.store.getSession(id)?.provider !== provider) continue
      if (!paused.includes(id) && !this.restingHarness(id)) continue
      this.handles.delete(id)
      void handle.dispose().catch(() => {})
      down.push(id)
    }
    return down
  }

  /** A harness the idle sweep could put down now: its thread idle or paused, nothing due at its idle, no ask open. */
  private restingHarness(id: string): boolean {
    if (this.starting.has(id) || !this.handles.has(id)) return false
    const status = this.store.getSession(id)?.status
    return (status === 'idle' || status === 'paused') && !this.holdsHarness(id) && !this.pendingApprovals.get(id)?.size && !this.openCards(id).length
  }

  /** The pids of the live harness processes, for the admission sampler. */
  harnessPids(): number[] {
    const pids: number[] = []
    for (const handle of this.handles.values()) {
      const pid = handle.pid?.()
      if (pid) pids.push(pid)
    }
    return pids
  }

  /** The live harnesses with their thread's provider, for admission's per-provider size. */
  harnesses(): Array<{ pid: number; provider: string }> {
    const live: Array<{ pid: number; provider: string }> = []
    for (const [id, handle] of this.handles) {
      const pid = handle.pid?.()
      if (pid) live.push({ pid, provider: this.row(id)?.provider ?? '' })
    }
    return live
  }

  /** The process guard's words for a call the host moves to the background (index.ts): `spare` before
   *  the harness is asked, so the call's processes outlive its result whichever the harness reports
   *  first; `settled` with the harness's answer. */
  callSpare: { spare(callId: string): void; settled(sessionId: string, callId: string, moved: boolean): void } | null = null

  /** The line the host adds to a finished shell call's result (index.ts: a dev server's forward). */
  toolResultTail: ((sessionId: string, callId: string, output: string) => Promise<string | null>) | null = null

  /** One thread's harness pid, null without a live process (threadPorts.ts walks its tree). */
  harnessPid(sessionId: string): number | null {
    return this.handles.get(sessionId)?.pid?.() ?? null
  }

  /** The line a queued row carries ("Queued  120 of 120 running"), null when not queued. */
  queuedLine(sessionId: string): string | null {
    return this.queuedOf(sessionId)?.line ?? null
  }

  /** What a queued row waits for as its board draws it ("Waiting for memory"), null when not queued or the word alone. */
  queuedDetail(sessionId: string): string | null {
    return this.queuedOf(sessionId)?.detail ?? null
  }

  private queuedOf(sessionId: string): QueuedLine | null {
    const line = this.queuedLines.get(sessionId)
    if (line) return line
    const meta = this.indexOf().byId.get(sessionId)
    return meta?.status === 'queued' ? this.scheduler.describe(meta) : null
  }

  /** The boot resume's room (resumeAfterBoot.ts): slots free under the cap,
   *  not counting the threads it is about to resume, whose rows still say
   *  running with no harness behind them. */
  bootResumeRoom(pending: readonly string[]): number {
    const cap = this.admission?.cap() ?? Number.POSITIVE_INFINITY
    const waiting = new Set(pending)
    // Every harness up or booting, plus the rows the resumer already picked
    // (still running by their row, their harness on its way): the index's
    // live rows outside the waiting list. The threads still waiting hold
    // nothing yet.
    const live = this.liveIds()
    for (const id of this.indexOf().live.keys()) if (!waiting.has(id)) live.add(id)
    return Math.max(0, cap - live.size)
  }

  /** A boot-resume thread past the cap: queued with its nudge, started by the
   *  scheduler as a slot frees (startQueued → resumeStopped). Its ledger row
   *  stays, so another restart before then resumes it all the same. */
  queueResume(sessionId: string, restartedAt?: number): void {
    this.resumePending.delete(sessionId)
    const meta = this.store.getSession(sessionId)
    if (!meta || meta.archived || meta.status === 'paused') return
    this.store.putOwedStart(sessionId, { kind: 'boot', input: { restartedAt, ...(this.revived.has(sessionId) ? { revived: true } : {}) }, state: 'waiting' })
    this.scheduler.noteQueued(sessionId)
    this.append(sessionId, { type: 'status', status: 'queued' })
    this.scheduler.schedule()
  }

  /** Start a queued thread now: boot the harness and send the message it
   *  holds — the path a send takes, past `after` and past the cap (the
   *  scheduler when the sibling settles or a slot frees; the strip's Start
   *  now). A boot-resume thread is resumed with its nudge instead. */
  stampGatewaySend(info: GatewaySendTiming): void {
    this.spans.gateway(info)
  }

  stampSendRow(row: EventRow): void {
    this.spans.rowOut(row)
  }

  async startQueued(sessionId: string): Promise<boolean> {
    const meta = this.store.getSession(sessionId)
    if (!meta || meta.status !== 'queued' || meta.archived) return false
    // A tree he paused starts nothing, whatever the row holds: Start now says why, and what it owes goes after his Resume.
    const refused = this.restartRefusal(sessionId)
    if (refused) throw new Error(refused)
    if (this.kickoffs.has(sessionId)) return false
    // Its job's home cannot be asked yet: Start now says so, and the row stays in line.
    const wait = this.jobWait(sessionId)
    if (wait) throw wait
    this.assertNotMoving(sessionId)
    // What the scheduler owes this thread, from its one record (`owed_starts`), never from the queue or the transcript.
    const owed = this.store.owedStart(sessionId)
    if (!owed || owed.state === 'cancelled') {
      this.append(sessionId, { type: 'status', status: 'idle' })
      return false
    }
    this.store.setOwedState(sessionId, 'picked')
    let done = (): void => {}
    const flight = { done: new Promise<void>((r) => (done = r)), dispatched: false }
    this.kickoffs.set(sessionId, flight)
    // The kickoff's last check, read by the driver once at its dispatch: his Pause or Stop since this pick wins. A check
    // that passes is the dispatch: the record says so, and from then his Stop interrupts the turn it opened.
    const asked = this.haltsOf(sessionId)
    const pausedAt = this.pausesOf(sessionId)
    const still = (): boolean => {
      const ok = !this.closed && this.haltsOf(sessionId) === asked && !this.isTreePaused(sessionId)
      if (ok && !flight.dispatched) {
        flight.dispatched = true
        // The record ends in this write; the words queued behind it stay saved apart (`saved_queues`) until they go.
        this.store.putOwedStart(sessionId, null)
      }
      return ok
    }
    // Which of his words stood it down, from his counters: his Stop when his halts moved by more than his Pauses
    // (`halts` counts both), his Pause when only they moved, null while neither has.
    const cause = (): 'pause' | 'stop' | null =>
      this.haltsOf(sessionId) === asked ? null : this.haltsOf(sessionId) - asked > this.pausesOf(sessionId) - pausedAt ? 'stop' : 'pause'
    try {
      if (owed.kind === 'boot') {
        if (owed.input.revived) this.revived.add(sessionId)
        let went = false
        try {
          went = await this.resumeStopped(sessionId, { restartedAt: owed.input.restartedAt, still })
        } catch (error) {
          // A boot that failed after his Stop or his Pause settles as that word, never as a failure of its own.
          const why = flight.dispatched ? null : cause()
          if (!why) throw error
          await this.cancelledStart(sessionId, why)
          return false
        }
        if (!went && !flight.dispatched) await this.cancelledStart(sessionId, cause())
        return went
      }
      // The kickoff owns its outcome until its send returns: an idle its driver says meanwhile is held (`kicking`), so a
      // refusal (Codex's turn/start) is on the row before the first idle any listener hears, and a stop is recorded
      // once. One that throws says why and rests; it is never queued again, so a refusal that keeps happening cannot
      // loop. Only a kickoff that went is a start: Start now answers false otherwise.
      const own = { idle: false }
      this.kicking.set(sessionId, own)
      let outcome: SendOutcome | null = null
      let thrown: unknown = null
      // A /compact made the start owed (the queue's head at boot) is a compaction: it takes the one claim, as the queue's
      // release does, so a second Compact while it runs is this one; a claim it did not use is let go.
      const opts = owed.input.opts as SendArgs | undefined
      const claims = !opts?.forward && isCompactCommand(owed.input.text ?? '') && !this.compactions.has(sessionId)
      if (claims) this.compactions.add(sessionId)
      try {
        outcome = await this.send(sessionId, owed.input.text ?? '', { ...opts, still, cause })
      } catch (error) {
        thrown = error
      } finally {
        if (this.kicking.get(sessionId) === own) this.kicking.delete(sessionId)
        if (claims && outcome !== 'sent') this.compactions.delete(sessionId)
      }
      // His Stop or his Pause overtook it before its dispatch (a stand-down, a failed boot, a driver setup that failed):
      // the one place that settles a cancelled start.
      const why = outcome !== 'sent' && !flight.dispatched ? cause() : null
      if (why) {
        await this.cancelledStart(sessionId, why)
        return false
      }
      if (thrown !== null && !this.closed) this.refusedOnRow(sessionId, thrown, 'idle')
      if (!this.closed && (own.idle || outcome === null) && isWorking(this.row(sessionId)?.status)) this.append(sessionId, { type: 'status', status: 'idle' })
      return outcome === 'sent'
    } finally {
      // The record ends unless his Pause kept it owed (back to waiting); a start that went, a Stop, a refusal end it.
      const left = this.store.owedStart(sessionId)?.state
      if (!this.closed && left !== 'waiting') this.store.putOwedStart(sessionId, null)
      this.kickoffs.delete(sessionId)
      done()
      // His Stop ended it: the queue goes once the flight is over (`cancelledStart`), never for a paused tree.
      if (this.releaseOnEnd.delete(sessionId)) setTimeout(() => {
        // A row at rest only: one a release already started lets the rest go at its own settle.
        const status = this.row(sessionId)?.status
        if (this.closed || this.isTreePaused(sessionId)) return
        // Its queue alone: a parked report waits for his next turn after his Stop.
        const atRest = status === 'idle' || status === 'watching' || status === 'error' || status === 'stopped'
        if (atRest && (this.queues.get(sessionId)?.length ?? 0) > 0) this.drainSettled(sessionId)
      }, 0)
    }
  }

  /** The start the scheduler owes is a /compact (the queue's head made the start owed at boot): a compaction already. */
  private owesCompaction(sessionId: string): boolean {
    const owed = this.owesStart(sessionId) ? this.store.owedStart(sessionId) : null
    return !!owed && owed.kind === 'brief' && !(owed.input.opts as { forward?: boolean } | undefined)?.forward && isCompactCommand(owed.input.text ?? '')
  }

  /** The boot resume's question: does the scheduler owe this thread its start? Then the scheduler sends it, with the
   *  restart time its record keeps, and the boot ledger leaves it alone. */
  deferToOwedStart(sessionId: string): boolean {
    if (!this.owesStart(sessionId)) return false
    this.resumePending.delete(sessionId)
    this.scheduler.schedule()
    return true
  }

  /** A start his Stop or his Pause overtook before its dispatch, of either kind (the brief or the boot nudge): the one
   *  place that settles it. His Stop: one stop row, the row at rest, its owed start and its ledger row gone (nothing
   *  resumes it after a restart). His Pause: its owed start waiting again, the row paused as a queued row. Either way
   *  the harness the start booted goes down, so the row holds no slot. */
  private async cancelledStart(sessionId: string, why: 'pause' | 'stop' | null): Promise<void> {
    if (!why || this.closed) return
    if (why === 'stop') {
      const dropped = this.store.owedStart(sessionId)
      // A stopped settle: what is parked for the thread waits for his next turn, and the stop a failing boot filed with
      // the host's resumer is his too, so nothing takes the thread up again.
      this.stopping.add(sessionId)
      this.resumer.halted([sessionId])
      // The harness down before the row rests: nothing the idle sets going finds it.
      await this.dropHandle(sessionId)
      // A row a Pause took meanwhile leaves paused first (paused takes no error row).
      const status = this.store.getSession(sessionId)?.status
      if (status === 'paused') {
        const next = this.store.updateSession(sessionId, { status: 'idle', busySince: null, pausedAt: null, frozenActiveElapsed: null })
        this.store.putPauseRecord(sessionId, null)
        this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
        this.appendStatus(sessionId, 'idle')
        if (next) this.notifyMeta(next)
      } else {
        this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
        if (status !== 'idle') this.append(sessionId, { type: 'status', status: 'idle' })
      }
      // His saved Stop and the ledger row go only now, with the stopped row and idle written: a restart during the
      // teardown finishes the Stop from the record.
      this.store.putOwedStart(sessionId, null)
      this.store.clearResumeAfterBoot([sessionId])
      // The one place that ends a start releases its queue, whichever door his Stop came through (his Stop, a master's
      // interrupt_agent): the words go on in order through admission, the first of them with the first message's
      // preamble when the brief it replaces never went. A tree being archived or deleted sends nothing (`drainQueue`).
      // The brief it replaces never went: the first real turn after it carries the first message's preamble, whatever
      // goes ahead of it (a /compact), and it stays owed across a restart until that turn takes it.
      if (dropped?.kind === 'brief' && (dropped.input.opts as { echoed?: { first?: boolean } } | undefined)?.echoed?.first) this.store.setOwesFirst(sessionId, true)
      // A teardown's Stop releases nothing, and its words are saved no more.
      if (dropped?.input.teardown) this.store.putSavedQueue(sessionId, null)
      else this.releaseOnEnd.add(sessionId)
      return
    }
    // His Pause: owed again, the row paused as a queued row, the harness down.
    this.store.setOwedState(sessionId, 'waiting')
    this.store.putPauseRecord(sessionId, { cut: false, was: 'queued' })
    if (this.store.getSession(sessionId)?.status !== 'paused') {
      this.appendStatus(sessionId, 'paused')
      const next = this.store.updateSession(sessionId, { status: 'paused', busySince: null, pausedAt: Date.now(), frozenActiveElapsed: 0 })
      if (next) this.notifyMeta(next)
    }
    this.store.clearResumeAfterBoot([sessionId])
    await this.dropHandle(sessionId)
  }

  /** The start each queued thread's scheduler pick has in flight, until it returns: whether its driver dispatched it
   *  yet, and when it is done (his Stop before the dispatch, and his Resume, wait for it). */
  private readonly kickoffs = new Map<string, { done: Promise<void>; dispatched: boolean }>()
  /** Starts his Stop ended before their dispatch: their queue is released when the flight is over. */
  private readonly releaseOnEnd = new Set<string>()

  /** At boot, the scheduler's records as they were: a start the host went down under before its dispatch is waiting
   *  again (a row it had moved on is queued again; a row his Pause took stays paused as queued); one that was
   *  dispatched is dropped, the boot resume owns that turn. A queued row from before records were kept gets its record
   *  once, from its brief. */
  private restoreOwedStarts(): void {
    // The words saved behind a start come back first, from their own key, whatever became of the start: behind a
    // dispatched one they wait for its turn (the boot resume's) to settle.
    const resumeOwed = new Set(this.store.listResumeAfterBoot().map((r) => r.sessionId))
    for (const { sessionId, items } of this.store.listSavedQueues()) {
      const meta = this.store.getSession(sessionId)
      if (!meta) {
        this.store.putSavedQueue(sessionId, null)
        continue
      }
      const [first, ...after] = items as (QueuedMessage & { handing?: boolean })[]
      // An item a release took and the host went down before its driver handed it over: owed still. It becomes the
      // start owed, so it goes through admission with its options and its row (an echo when its row was written), and
      // the boot resume leaves the thread to it. A start already owed holds it (written as the release queued at the
      // cap); an archived thread keeps it in its queue.
      if (first?.handing) {
        const { id: _id, text: words, ts: _ts, handing: _handing, ...headOpts } = first
        // A steer into a live turn whose resume the boot ledger owes: the turn's recovery goes first, and the words go
        // as the plain head of the queue (its echo) once the resumed turn settles.
        // The same for one with no row yet: it opened nothing, so the turn the ledger owes is an older one.
        if ((headOpts.steer || !headOpts.echoed) && resumeOwed.has(sessionId)) {
          const { steer: _steer, ...plain } = headOpts
          this.queues.set(sessionId, [{ ...plain, id: first.id, text: words, ts: first.ts }, ...after])
          this.store.putSavedQueue(sessionId, this.queues.get(sessionId)!)
          continue
        }
        if (this.store.owedStart(sessionId)) {
          this.queues.set(sessionId, after)
          this.store.putSavedQueue(sessionId, after)
          continue
        }
        // An archived thread keeps it in its queue; so does a paused one, so his Resume releases it (an uncut pause) or
        // the continued turn's settle does (a cut one).
        if (meta.archived || meta.status === 'paused') {
          this.queues.set(sessionId, [{ ...headOpts, id: first.id, text: words, ts: first.ts }, ...after])
          this.store.putSavedQueue(sessionId, this.queues.get(sessionId)!)
          continue
        }
        this.store.putOwedStart(sessionId, { kind: 'brief', input: { text: words, opts: { ...headOpts, released: true } }, state: 'waiting' })
        this.queues.set(sessionId, after)
        this.store.putSavedQueue(sessionId, after)
        this.store.clearResumeAfterBoot([sessionId])
        if (meta.status !== 'queued') {
          this.store.updateSession(sessionId, { status: 'queued', busySince: null })
          this.appendStatus(sessionId, 'queued')
        }
        continue
      }
      this.queues.set(sessionId, items as QueuedMessage[])
      this.keptQueues.add(sessionId)
    }
    for (const { sessionId, state } of this.store.listOwedStarts()) {
      // An older build's dispatched record: its turn is the boot resume's.
      if (state === 'dispatched') {
        this.store.putOwedStart(sessionId, null)
        continue
      }
      // His Stop came while it was in flight and the host went down before it settled: finished now, nothing sent.
      if (state === 'stopped') {
        const was = this.store.owedStart(sessionId)
        this.store.clearResumeAfterBoot([sessionId])
        // A teardown's Stop (Archive, Delete) promotes nothing: the words it held are not sent.
        if (was?.input.teardown) {
          this.queues.delete(sessionId)
          this.store.putSavedQueue(sessionId, null)
        }
        const meta = this.store.getSession(sessionId)
        if (meta && meta.status !== 'idle') {
          this.store.updateSession(sessionId, { status: 'idle', busySince: null, pausedAt: null, frozenActiveElapsed: null })
          this.store.putPauseRecord(sessionId, null)
          this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
          this.appendStatus(sessionId, 'idle')
        }
        // What he queued behind it goes on through admission after the boot, never the brief: its head becomes the
        // start owed (its row written when it goes), the rest waits behind it, so a second restart keeps them all.
        // The brief it replaces never went: the first real turn after it carries the first message's rules, whether
        // words wait behind it or he types them after the boot.
        if (was?.kind === 'brief' && (was.input.opts as { echoed?: { first?: boolean } } | undefined)?.echoed?.first) this.store.setOwesFirst(sessionId, true)
        const [head, ...rest] = this.queues.get(sessionId) ?? []
        if (head) {
          const { id: _id, text: words, ts: _ts, ...headOpts } = head
          // It keeps its place ahead of what was queued behind it, a /compact included (`released`).
          this.store.putOwedStart(sessionId, { kind: 'brief', input: { text: words, opts: { ...headOpts, released: true } }, state: 'waiting' })
          this.queues.set(sessionId, rest)
          this.store.putSavedQueue(sessionId, rest)
          this.store.updateSession(sessionId, { status: 'queued' })
          this.appendStatus(sessionId, 'queued')
        } else this.store.putOwedStart(sessionId, null)
        continue
      }
      if (state !== 'picked') continue
      this.store.setOwedState(sessionId, 'waiting')
      const meta = this.store.getSession(sessionId)
      // Picked and never dispatched (the dispatch ends the record): queued again, from a live row or from an idle one
      // (a kept far start's brief stored as the host stopped, before its status was written: `SendArgs.owed`).
      if (meta && (LIVE_STATUSES.has(meta.status) || meta.status === 'idle')) {
        this.store.updateSession(sessionId, { status: 'queued', busySince: null })
        this.store.clearResumeAfterBoot([sessionId])
      }
    }
    for (const id of [...this.indexOf().queued.keys()]) this.owedFromBrief(id)
  }

  /** Threads whose queue came back at boot and that have sent none of it yet. */
  private readonly keptQueues = new Set<string>()

  /** A thread at rest with words waiting since before the boot, and nothing that keeps them there: a refusal of the
   *  first one, or his Stop. (What holds any queue, a pause or a recovery owed, is `queueHold`'s.) */
  private keptWaits(sessionId: string): boolean {
    const head: QueuedSendOpts | undefined = this.queues.get(sessionId)?.[0]
    return this.keptQueues.has(sessionId) && !!head && !head.refused && this.row(sessionId)?.status === 'idle' && !this.stopMarked(sessionId)
  }

  /** After the boot resume: the words that waited on a thread whose turn was over go, as at a settle. Each start meets
   *  the running cap (`admit`), one thread at a time with the boot resume's pause between two. A thread whose turn came
   *  back lets its own go when that turn settles. */
  async sendKeptQueues(gapMs = BOOT_RESUME_GAP_MS): Promise<void> {
    for (const id of [...this.keptQueues]) {
      if (this.closed) return
      if (!this.keptWaits(id)) continue
      this.drainQueue(id)
      await new Promise((r) => setTimeout(r, gapMs))
    }
  }

  /** A queued row with no record gets its record from its brief, its last user row: at boot alone, for a row queued
   *  before records were kept (the upgrade). Answers whether it wrote one. */
  private owedFromBrief(sessionId: string): boolean {
    if (this.store.getSession(sessionId)?.status !== 'queued' || this.store.owedStart(sessionId)) return false
    const row = this.store.lastUserRow(sessionId)
    if (row?.event.type !== 'user-text') return false
    this.store.putOwedStart(sessionId, {
      kind: 'brief',
      input: { text: row.event.text, opts: { attachments: row.event.attachments, ask: row.event.ask, echoed: { first: row.first }, ts: row.ts } },
      state: 'waiting'
    })
    return true
  }

  /** The scheduler owes this thread its start, not yet dispatched (waiting, picked, or picked with his Stop saved): every
   *  other input waits behind it. */
  private owesStart(sessionId: string): boolean {
    const state = this.store.owedStart(sessionId)?.state
    return state === 'waiting' || state === 'picked' || state === 'stopped'
  }

  /** Input into a thread the scheduler owes a start. A start cancelled with its row (Remove from queue, Archive) comes
   *  back first, as at his Restore, and the thread with it; then the input waits behind the owed start as a plain
   *  queued message, so it never takes the start's place. Answers whether it held the input. */
  private heldBehindOwed(sessionId: string, text: string, opts?: SendArgs): boolean {
    if (!this.store.owedStart(sessionId)) return false
    // A message the thread refuses is refused at once, in its words, as on every other path: never queued behind the
    // start, never reviving a removed one.
    const refused = this.turnRefusalOf?.(sessionId)
    if (refused) throw new Error(refused)
    const meta = this.store.getSession(sessionId)
    const fence = meta ? this.runSettingsRefusal(meta, opts ?? {}) : null
    if (fence) throw new WorkRefused(fence)
    if (this.reviveOwed(sessionId)) {
      const next = this.store.updateSession(sessionId, { archived: false })
      if (next) this.notifyMeta(next)
      this.coldMover?.kick()
      this.scheduler.schedule()
    }
    if (!this.owesStart(sessionId)) return false
    this.queueAdd(sessionId, text, opts as QueuedSendOpts)
    return true
  }

  /** An archived thread back in his list by an act of his own that asks it for something (his message, his press on
   *  what it held in the Outbox), its cancelled start with it. The app's own acts never call it. Null: it was not archived. */
  revive(sessionId: string): SessionMeta | null {
    if (!this.store.getSession(sessionId)?.archived) return null
    this.assertNotMoving(sessionId)
    if (this.reviveOwed(sessionId)) this.scheduler.schedule()
    const next = this.store.updateSession(sessionId, { archived: false })
    if (!next) return null
    this.notifyMeta(next)
    // A long thread's cold rows and index rows are cleared behind the flip (cold.ts).
    this.coldMover?.kick()
    return next
  }

  /** A cancelled record back to waiting, exactly as it was (his Restore). Answers whether there was one. */
  private reviveOwed(sessionId: string): boolean {
    if (this.store.owedStart(sessionId)?.state !== 'cancelled') return false
    this.store.setOwedState(sessionId, 'waiting')
    return true
  }

  /** A send the host made that failed with words of its own (its driver's `SendRefused`, a kickoff's throw): the
   *  reason on the row, then the status the caller settles it to. The one writer of that reason. */
  private refusedOnRow(sessionId: string, error: unknown, status: 'idle' | 'error'): void {
    this.append(sessionId, { type: 'error', message: error instanceof Error ? error.message : String(error) })
    if (status === 'error' || isWorking(this.row(sessionId)?.status)) this.append(sessionId, { type: 'status', status })
  }

  // ── folds ───────────────────────────────────────────────────────────

  foldOf(sessionId: string): FoldRow | undefined {
    return this.folds.get(sessionId)
  }

  /** append() owns this session's fold row: its task fold is warm, or being
   *  read (warmFold), so the sweep leaves it alone. */
  isFoldWarm(sessionId: string): boolean {
    return this.todoFolds.has(sessionId) || this.warming.has(sessionId)
  }

  /** Resolves once a warm-up in flight for the session has landed (tests, and
   *  anything that must read the fold row a send just started). */
  whenFoldWarm(sessionId: string): Promise<void> {
    return this.warming.get(sessionId)?.done ?? Promise.resolve()
  }

  private putFold(fold: FoldRow): void {
    this.store.putFold(fold)
    this.folds.set(fold.sessionId, fold)
    this.foldDirty.delete(fold.sessionId)
  }

  /** Keep the fold in memory and land its row later (see foldDirty). */
  private deferFold(fold: FoldRow): void {
    this.folds.set(fold.sessionId, fold)
    this.foldDirty.add(fold.sessionId)
    if (!this.foldTimer) this.foldTimer = setTimeout(() => this.flushFolds(), FOLD_LAND_MS)
  }

  /** Write every deferred fold row now in a single SQLite transaction, after the rows they folded: a stored fold
   *  never stands ahead of its log. */
  flushFolds(): void {
    if (this.foldTimer) clearTimeout(this.foldTimer)
    this.foldTimer = null
    if (this.foldDirty.size === 0) return
    this.store.flushEvents()
    const batch: FoldRow[] = []
    for (const id of this.foldDirty) {
      const fold = this.folds.get(id)
      if (fold) batch.push(fold)
    }
    if (batch.length > 0) this.store.putFolds(batch)
    this.foldDirty.clear()
  }

  /** Land swept rows and push each session's meta so its sidebar row
   *  fills in live — one shared index for the whole batch. */
  commitFolds(rows: FoldRow[]): void {
    if (this.closed) return
    // A session append() took meanwhile has a newer row than the sweep's.
    rows = rows.filter((fold) => !this.isFoldWarm(fold.sessionId))
    for (const fold of rows) this.putFold(fold)
    const index = this.indexOf()
    for (const fold of rows) {
      const meta = index.byId.get(fold.sessionId)
      if (!meta) continue
      const decorated = this.decorate(meta, index)
      this.emitMeta(decorated, 'folds')
    }
  }

  /**
   * The in-memory task fold, or null while it is being read. A session first
   * appended to in this process starts from its stored fold row: when the row
   * and its task snapshot stand at the log's last row (a turn that ended before
   * a clean stop) the fold is warm at once, with no read. A
   * row behind the log, or none, is caught up off the loop (warmFold): the
   * rows through the log's last seq now are read on the reader worker, and
   * every row appended from here on waits in `warming` and folds in after
   * them, so no row is lost or folded twice.
   */
  private todoFoldOf(sessionId: string): TodoFold | null {
    const warm = this.todoFolds.get(sessionId)
    if (warm) return warm
    if (this.warming.has(sessionId)) return null
    const last = this.store.lastSeq(sessionId)
    const fold = this.folds.get(sessionId)
    const current = fold && fold.foldVersion === FOLD_VERSION ? fold : null
    const snap = reviveTodo(current?.todo)
    if (last === 0 || (current && snap && current.foldedSeq >= last && snap.seq >= last)) {
      const todo = snap?.todo ?? newTodoFold()
      this.todoFolds.set(sessionId, todo)
      return todo
    }
    let finish!: () => void
    const done = new Promise<void>((resolve) => (finish = resolve))
    this.warming.set(sessionId, { live: [], done })
    void this.warmFold(sessionId, current, snap, last).catch((error) => {
      console.warn(`[folds] ${sessionId}: warm-up failed:`, error instanceof Error ? error.message : error)
    }).finally(finish)
    return null
  }

  /** Rows appended while a warm-up reads, folded in after it (todoFoldOf). */
  private warming = new Map<string, { live: EventRow[]; done: Promise<void> }>()

  /** Catch a session's folds up to `through` off the loop, fold the rows
   *  appended meanwhile, land the row and push the meta when the sidebar's
   *  view of it moved. */
  private async warmFold(
    sessionId: string,
    current: FoldRow | null,
    snap: { todo: TodoFold; seq: number } | null,
    through: number
  ): Promise<void> {
    const state = current
      ? { todo: snap?.todo ?? newTodoFold(), goal: current.goal, canContinue: current.canContinue, failure: current.failure ?? null, seq: current.foldedSeq }
      : newFoldState()
    const todoSeq = current && snap ? snap.seq : 0
    try {
      await foldLog(this.store, sessionId, state, todoSeq, through)
    } catch (error) {
      // The store closed under the read (shutdown, a test): nothing to land.
      console.warn(`[folds] ${sessionId}: warm-up read failed:`, error instanceof Error ? error.message : error)
      this.warming.delete(sessionId)
      return
    }
    const waiting = this.warming.get(sessionId)
    if (this.closed) {
      this.warming.delete(sessionId)
      return
    }
    // Deleted or moved away meanwhile: nothing to keep.
    if (!waiting) return
    this.warming.delete(sessionId)
    for (const row of waiting.live) foldEvent(state, row)
    this.todoFolds.set(sessionId, state.todo)
    const before = this.folds.get(sessionId)
    const next = toFoldRow(sessionId, state)
    this.putFold(next)
    const moved =
      JSON.stringify([before?.tasks ?? null, before?.goal ?? null, before?.canContinue ?? false, before?.failure ?? null]) !==
      JSON.stringify([next.tasks, next.goal, next.canContinue, next.failure])
    const meta = moved ? this.row(sessionId) : null
    if (meta) this.notifyMeta(meta)
  }

  /** A status event appended outside append() (boot reset, pause, resume):
   *  it changes no persisted fold output, so a current row just advances
   *  its watermark; a stale or missing row stays for the sweep. */
  private appendStatus(sessionId: string, status: SessionStatus): EventRow {
    const event: AgentEvent = { type: 'status', status }
    const row = this.store.appendEvent(sessionId, event)
    // No event listener hears this row, and a turn's edge is what tells his changes in an opened repo from the thread's.
    void this.checkpoints?.edge?.(sessionId, status).catch(() => {})
    const waiting = this.warming.get(sessionId)
    if (waiting) {
      waiting.live.push(row)
      return row
    }
    const warm = this.todoFolds.get(sessionId)
    if (warm) foldTodo(warm, event, row.ts)
    const fold = this.folds.get(sessionId)
    if (fold && fold.foldedSeq === row.seq - 1 && fold.foldVersion === FOLD_VERSION) {
      this.putFold({ ...fold, foldedSeq: row.seq, todo: warm ? serializeTodo(warm, row.seq) : fold.todo })
    }
    return row
  }

  /** Snapshot the session's already-dirty files once per session and cwd,
   *  off the send path: a message reaches the harness while this runs. The
   *  store's per-session chain orders every later record behind this
   *  ensure, and the claude driver's write tools wait on it (awaitBaseline),
   *  so the snapshot still precedes the agent's first write. Never throws:
   *  a failure here only costs undo for that turn. */
  private armBaseline(sessionId: string): Promise<void> {
    // A sister has no shell or file tools and can never edit the repo: skip checkpoint baseline work.
    if (this.closed || this.store.sisterOf(sessionId)) return Promise.resolve()
    const cwd = checkpointCwd(this.store.getSession(sessionId))
    if (!this.checkpoints || !cwd) return Promise.resolve()
    const armed = this.checkpoints.ensure(sessionId, cwd).catch(() => {})
    this.baselines.set(sessionId, armed)
    void armed.then(() => {
      if (this.baselines.get(sessionId) === armed) this.baselines.delete(sessionId)
    })
    return armed
  }

  /** Resolves once the session's in-flight baseline (if any) has landed. */
  awaitBaseline(sessionId: string): Promise<void> {
    return this.baselines.get(sessionId) ?? Promise.resolve()
  }

  /**
   * Idle disposal — what keeps dozens of sessions cheap. A handle whose
   * session has sat idle past the threshold is dropped; the session stays
   * listed and the next send lazily restarts the harness via resume.
   * A 'watching' session whose background tasks or crons live in the
   * harness is never swept: resume cannot bring them back, and it settles
   * idle on its own when the work lands. One watching on the host alone (a
   * master's batch, a subagent) is parked once its harness is quiet: the row
   * stays watching and the wake resumes it (`parked`).
   */
  startIdleSweep(idleMs?: number): void {
    this.sweepTimer = setInterval(() => void this.sweepIdle(Date.now(), idleMs), IDLE_SWEEP_EVERY_MS)
    this.sweepTimer.unref?.()
  }

  /** The host's listeners and process tree for the idle sweep's guards (threadPorts.ts `scanHost`), shared
   *  by every sweep within a few seconds; tests set their own. */
  idleScan: (maxAgeMs?: number) => Promise<Scan> = (() => {
    const scanner = new SharedScanner()
    return (maxAgeMs = 5_000) => scanner.get(maxAgeMs)
  })()

  /** How long one thread's idle harness stays: its driver's own, else the sweep's, else IDLE_DISPOSE_MS. */
  private idleDisposeMsOf(id: string, idleMs?: number): number {
    const provider = this.store.getSession(id)?.provider
    return (provider ? BUILT_IN_DRIVERS[provider]?.idleDisposeMs : undefined) ?? idleMs ?? IDLE_DISPOSE_MS
  }

  /** Something still comes at the thread's idle (the turn pass, queued messages, reports, a drain or a
   *  nudge): its harness stays, for the sweep as for reclaimIdle. */
  private holdsHarness(id: string): boolean {
    if (this.passActive.has(id) || this.passPending.has(id) || this.draining.has(id)) return true
    // The harness runs something of the thread's own between turns (Claude's tasks and crons, Codex's background exec
    // session), whatever the row's status says.
    if (this.handles.get(id)?.holdsHarness?.() === true) return true
    return (this.queues.get(id)?.length ?? 0) > 0 || this.reportsDue(id) || this.nudging.has(id)
  }

  /** One pass of the idle sweep. A harness whose process tree still listens on a port (a dev server the agent
   *  started, maybe under nohup) stays up: putting it down could take the server with it (T3 Code #50037). So does one
   *  with a command of the agent's still running below it, for WORK_HOLD_MS after the thread's last activity.
   *  Returns the ids put down. */
  async sweepIdle(now = Date.now(), idleMs?: number): Promise<string[]> {
    const due: Array<{ id: string; handle: DriverHandle; last: number; park: boolean }> = []
    const free = (id: string): boolean => !this.holdsHarness(id) && !this.starting.has(id) && !this.pendingApprovals.get(id)?.size && !this.openCards(id).length
    // Watching on the host alone (its batch, a subagent): no task, timer or turn of its own in the harness.
    const parkable = (id: string, handle: DriverHandle): boolean => handle.quiet?.() === true && !this.watching.get(id)?.length
    const sweepable = (id: string, handle: DriverHandle): boolean | 'park' => {
      const status = this.store.getSession(id)?.status
      if (!free(id)) return false
      return status === 'idle' || (status === 'watching' && parkable(id, handle) && 'park')
    }
    const lastOf = (id: string): number =>
      // A harness booted ahead of a send (focusBoot) counts from its boot; a watch from its start.
      Math.max(this.lastActivity.get(id) ?? 0, this.focusBoots.get(id) ?? 0, this.watchingSince.get(id) ?? 0)
    for (const [id, handle] of this.handles) {
      // Its status and its rest first: `free` reads the end of its log, and nearly no harness is due.
      const status = this.store.getSession(id)?.status
      if (status !== 'idle' && status !== 'watching') continue
      const last = lastOf(id)
      if (now - last <= (status === 'watching' ? WATCH_PARK_MS : this.idleDisposeMsOf(id, idleMs))) continue
      const how = sweepable(id, handle)
      if (how) due.push({ id, handle, last, park: how === 'park' })
    }
    if (!due.length) return []
    // A scan that fails guards nothing for an idle harness (the sweep frees as it did before the guard); a watching
    // one is parked only on a scan that shows nothing of the agent's below it.
    const scan = due.some(({ handle }) => handle.pid?.() != null) ? await this.idleScan().catch(() => null) : null
    if (this.closed) return []
    const freed: string[] = []
    for (const [n, { id, handle, last, park }] of due.entries()) {
      // A few a turn of the loop, so nobody waits behind a whole fleet going down.
      if (n && n % SWEEP_A_TURN === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve))
        if (this.closed) return freed
      }
      // The scan and each turn took a moment: the thread may have woken, run a turn, or gone, meanwhile.
      if (this.handles.get(id) !== handle || lastOf(id) !== last || sweepable(id, handle) !== (park ? 'park' : true)) continue
      const pid = handle.pid?.() ?? null
      if (scan && pid !== null && listensUnder(scan, pid)) continue
      if (park && (pid === null || !scan || workUnder(scan, pid))) continue
      if (!park && scan && pid !== null && now - last < WORK_HOLD_MS && workUnder(scan, pid)) continue
      this.handles.delete(id)
      if (park) this.parked.add(id)
      void handle.dispose().catch(() => {})
      freed.push(id)
    }
    // A slot freed: the queue moves.
    if (freed.length) this.scheduler.schedule()
    return freed
  }

  // ── an update's drain (updateDrain.ts) ─────────────────────────────────

  /** Every thread with a harness at work, as the drain reads it: its turn open (running, or starting while its
   *  message is on its way) or over with its own commands still running (watching). A turn waiting on him is left as
   *  it is: a restart keeps its card. */
  drainThreads(): DrainThread[] {
    const out: DrainThread[] = []
    for (const id of new Set([...this.handles.keys(), ...this.starting.keys()])) {
      const meta = this.row(id)
      if (!meta || meta.archived) continue
      if (meta.status !== 'running' && meta.status !== 'starting' && meta.status !== 'watching') continue
      const jobs = (this.watching.get(id) ?? []).filter((t) => !t.foreground).map((t) => ({ label: t.label, startedAt: t.startedAt, kind: t.kind }))
      const status = meta.status === 'watching' ? 'watching' : meta.status === 'starting' || this.starting.has(id) ? 'starting' : 'running'
      out.push({ id, status, ...this.openCalls.counts(id), jobs })
    }
    return out
  }

  /** Whether the host starts no new turn (the drain's): a send that would open one waits queued with its words kept,
   *  and starts when the door opens or after the restart. */
  closeTurns(closed: boolean): void {
    this.scheduler.close(closed ? DRAIN_QUEUED_DETAIL : null)
  }

  /** Park a thread for an update: its harness is put down where it stands, between two steps, and its row stays
   *  running with its place in the restart ledger, so the boot brings it back as it does a cut turn, told it was
   *  parked. `at`: when the drain began (one record a drain). Throws when its turn is no longer open. */
  async parkForUpdate(sessionId: string, jobs: string[], at: number): Promise<void> {
    const meta = this.row(sessionId)
    if (!meta || (meta.status !== 'running' && meta.status !== 'starting')) throw new Error('its turn is over')
    // The marks first: with no harness behind the row, the liveness sweep and the limit resumer leave it alone, a
    // shutdown records it, and its dead harness's last words are dropped.
    this.updateParked.set(sessionId, jobs)
    this.resumePending.add(sessionId)
    const record = readParked(this.store.getSetting(DRAIN_PARKED_SETTING))
    const next = record && record.at === at ? record : { at, threads: {} }
    next.threads[sessionId] = jobs
    this.store.setSetting(DRAIN_PARKED_SETTING, JSON.stringify(next))
    this.recordMidTurn(sessionId, Date.now())
    await this.dropHandle(sessionId, { replacing: true })
  }

  /** The update did not come: a parked thread goes on, on a fresh harness, told the update was called off. */
  async resumeParked(sessionId: string): Promise<void> {
    if (!this.updateParked.has(sessionId)) return
    await this.resumeStopped(sessionId, { calledOff: true })
  }

  /** What ended with a parked thread's harness, once: this process's mark, else (after the restart) the drain's
   *  record on disk. Null for a thread no drain parked. `consume`: the resume that tells it. */
  private takeParked(sessionId: string, consume: boolean): string[] | null {
    const here = this.updateParked.get(sessionId)
    if (!consume) return here ?? null
    this.updateParked.delete(sessionId)
    const record = readParked(this.store.getSetting(DRAIN_PARKED_SETTING))
    const kept = record?.threads[sessionId]
    if (record && kept) {
      delete record.threads[sessionId]
      this.store.setSetting(DRAIN_PARKED_SETTING, Object.keys(record.threads).length ? JSON.stringify(record) : null)
    }
    return here ?? kept ?? null
  }

  /** Shutdown (SIGTERM, before-quit): every thread whose turn is in flight,
   *  with a harness behind it (or one queued for a resume that this process
   *  never got to), so the next boot can resume it (resumeAfterBoot.ts). A
   *  paused thread is never recorded: the user stopped it and it stays so.
   *  The ledger already holds these rows (append() writes one on every
   *  running status and clears it when the turn settles, so a death that
   *  skips this handler, Chromium's D-Bus abort under systemd's group
   *  SIGTERM for one, leaves the right set behind); this pass stamps the
   *  shutdown's time on them for the nudge. Synchronous end to end, because
   *  it runs from a signal handler that exits right after; the batched event
   *  rows land first so the recorded user seq is the one on disk. Returns
   *  the recorded ids. */
  recordForResume(now = Date.now()): string[] {
    this.store.flushEvents()
    const rows: ResumeAfterBootRow[] = []
    for (const s of this.store.listSessions({ archived: false })) {
      if (s.status !== 'running' && s.status !== 'starting') continue
      if (this.store.sisterOf(s.id)) continue
      const inFlight =
        this.handles.has(s.id) || this.starting.has(s.id) || this.resumePending.has(s.id)
      if (!inFlight) continue
      rows.push({
        sessionId: s.id,
        recordedAt: now,
        lastUserSeq: this.store.lastUserTurnSeq(s.id),
        shutdownAt: now
      })
    }
    this.store.recordResumeAfterBoot(rows)
    return rows.map((r) => r.sessionId)
  }

  /** The seq of each session's latest user turn this process appended; the
   *  ledger row written on the running status carries it. */
  private readonly lastUserSeq = new Map<string, number>()

  /** The ledger row for a thread whose turn a harness is working now. */
  private recordMidTurn(sessionId: string, at: number): void {
    if (this.store.sisterOf(sessionId)) return
    this.store.recordResumeAfterBoot([
      { sessionId, recordedAt: at, lastUserSeq: this.lastUserSeq.get(sessionId) ?? null, shutdownAt: null }
    ])
  }

  /** Boot a fresh harness on a thread whose last one is gone, and tell it to
   *  pick the turn back up. The one Resume path for a dead harness: the boot
   *  resumer (resumeAfterBoot.ts, with the shutdown's time), the strip's
   *  Resume button and `session.resume` on a stopped thread all come here.
   *  The row may still say running (boot, before the liveness sweep) or
   *  stopped. A paused, archived or missing thread is left alone (false).
   *  Throws when the harness cannot boot or refuses the nudge; the row then
   *  reads error, as a failed Continue does. */
  /** `still`: a queued boot nudge's own last check (`startQueued`), asked with this one at the driver's dispatch. */
  async resumeStopped(sessionId: string, opts: { restartedAt?: number; still?: () => boolean; calledOff?: boolean } = {}): Promise<boolean> {
    if (this.closed) return false
    // A sister's cut answer stays cut: the host never nudges her; he asks again.
    if (this.store.sisterOf(sessionId)) return false
    this.resumePending.delete(sessionId)
    const meta = this.store.getSession(sessionId)
    // A thread of a tree he paused waits for his Resume of the tree (the one admission).
    if (!meta || meta.archived || meta.status === 'paused' || this.restartRefusal(sessionId) !== null) return false
    // His Stop stands, though the restart came before its settle or its harness's teardown: the boot nudges nothing, a
    // lost watch included, and the row the restart left live settles (R4-S2).
    if (opts.restartedAt !== undefined && this.stopMarked(sessionId)) {
      if (meta.status !== 'idle' && meta.status !== 'error') this.append(sessionId, { type: 'status', status: 'idle' })
      return false
    }
    // The gate at the send: his Pause or Stop after this admission ends the recovery, after the teardown, after the
    // boot and at the driver's acceptance alike.
    const asked = this.haltsOf(sessionId)
    const still = (): boolean => !this.closed && this.haltsOf(sessionId) === asked && !this.isTreePaused(sessionId)
    // The boot brings back turns a restart cut. One that had already failed on a limit or a cut turn (a watching
    // master among them) is the limit resumer's: its cap and its clock decide, and it gets one nudge, not two.
    if (opts.restartedAt !== undefined && this.resumer.rowOf(sessionId) && this.storedContinuableError(sessionId)) return false
    this.assertNotMoving(sessionId)
    // Its job's home cannot be asked yet: owed in the scheduler's line, never failed.
    if (this.jobWait(sessionId)) {
      this.queueResume(sessionId, opts.restartedAt)
      return false
    }
    await this.dropHandle(sessionId)
    this.harnessGoneSince.delete(sessionId)
    if (!still()) return false
    // The working clock carries on from where the dead harness left it.
    const frozen = Math.max(
      0,
      meta.status === 'stopped'
        ? (meta.frozenActiveElapsed ?? 0)
        : meta.busySince
          ? Date.now() - meta.busySince
          : 0
    )
    const when = opts.restartedAt ? new Date(opts.restartedAt).toISOString() : null
    // The clock's anchor, once, before the boot: the strip counts the
    // carried elapsed through the boot and the nudge's send alike (m4/
    // master-resume.json read 4 s on the strip and "Worked for 1s" on the
    // closing line when the stamp came after both). The `starting` row's
    // own stamp (fresh from a stopped row) is replaced by the anchor, and
    // the `running` row after the send keeps it (`starting` is no settled
    // row). A watching master's frozen 0 starts the clock now.
    const anchor = Date.now() - frozen
    // What it waited on when the host went down, when its turn was over and only its commands kept it alive.
    const lost = this.lostWatches.get(sessionId)
    this.lostWatches.delete(sessionId)
    // Parked by an update's drain between two steps, not cut: its one line says so, and names what ended with its harness.
    const parked = this.takeParked(sessionId, opts.restartedAt !== undefined || opts.calledOff === true)
    // A cut turn goes on as the turn it was; a watching thread's nudge is the app's.
    this.nextTurnBy.set(sessionId, meta.status === 'watching' || lost ? 'app' : this.turnStartedBy(sessionId))
    // The turn's message was on its way to the harness and nothing came back: it may not have been read, and the host
    // never sends it twice. He is told, under it (a steer's own stamp says it already); a writer who is a thread, with
    // its next turn; the thread itself, in its nudge.
    const unread = opts.restartedAt !== undefined && !lost && !parked ? this.endsUnread(sessionId) : null
    if (unread && !unread.stamped) this.append(sessionId, { type: 'notice', kind: 'harness', message: MAYBE_UNREAD })
    if (unread?.by?.kind === 'thread' && !unread.by.environmentId && this.row(unread.by.sessionId))
      this.holdNotice(unread.by.sessionId, `Your last message to "${meta.title}" (${sessionId}) may not have been read: Docket restarted just as it was sent. Docket does not send it again: do so if that thread does not answer it.`)
    // A harness with no session of its own to resume reads the thread first, as on a Continue.
    const handoff = this.lostNativeHandoff(meta)
    this.append(sessionId, { type: 'status', status: 'starting' })
    const anchored = this.store.updateSession(sessionId, { busySince: anchor, pausedAt: null, frozenActiveElapsed: null })
    if (anchored) this.notifyMeta(anchored)
    try {
      void this.armBaseline(sessionId)
      this.quietBoots.add(sessionId)
      const handle = await this.handleFor(sessionId).finally(() => this.quietBoots.delete(sessionId))
      // His Pause while it booted: the row is paused with its record, and nothing goes.
      if (!still()) return false
      this.lastActivity.set(sessionId, Date.now())
      const cause = when
        ? `The host restarted during your turn at ${when}; continue where you left off.`
        : 'The harness behind your turn was gone and has been started again; continue where you left off.'
      await this.sendCarryingRules(
        handle,
        sessionId,
        (handoff ? `${handoff}\n\n` : '') + (parked && !lost
          ? parkedNudge(parked, when, opts.calledOff === true)
          : lost
          ? lostWatchNudge(lost, when)
          : `<host-restarted>\n${cause} Check your task list and your last few actions, finish anything half-done, and keep going. A command that was running, in the foreground or the background, died with the harness: start it again if it is still needed. Do not restart completed work. If the work was already complete, say so in one short line.${unread ? MAYBE_UNREAD_NUDGE : ''}\n</host-restarted>`),
        { still: opts.still ? () => still() && opts.still!() : still }
      )
      // His Pause came while the harness's answer was still to come (Codex's turn/start): the turn it opened is
      // stopped, and the row stays paused with its record.
      if (!still()) {
        handle.interrupt()
        return false
      }
    } catch (error) {
      if (this.closed) return false
      if (error instanceof BootStopped || error instanceof SendStoodDown) return false
      // A refusal after his newer Stop, Pause or word is no longer this attempt's to write.
      if ((error instanceof SendRefused || error instanceof JobNotReady) && !still()) return false
      if (error instanceof JobNotReady) {
        // It dropped after the look above, or the home is a computer that is not up: back in line, asked again in a while.
        const misses = this.jobHolds.get(sessionId)?.misses ?? 0
        this.jobHolds.set(sessionId, { until: Date.now() + Math.min(JOB_AGAIN_MS * 2 ** misses, JOB_AGAIN_MOST_MS), wait: error, misses: misses + 1 })
        this.queueResume(sessionId, opts.restartedAt)
        return false
      }
      const current = this.store.getSession(sessionId)
      if (current && current.status !== 'paused') {
        // A setup its driver refused says why; a failed boot already has the one row `handleFor` wrote.
        if (error instanceof SendRefused) this.refusedOnRow(sessionId, error, 'error')
        else this.append(sessionId, { type: 'status', status: 'error' })
      }
      throw error
    }
    this.append(sessionId, {
      type: 'status',
      status: 'running',
      detail: parked && !lost ? (opts.calledOff ? 'Resumed: the update was called off' : 'Resumed after the update') : when ? `Resumed after the host restarted at ${when}` : 'Resumed on a fresh harness'
    })
    this.lastActivity.set(sessionId, Date.now())
    this.jobHolds.delete(sessionId)
    if (this.revived.delete(sessionId)) this.saidRevived(sessionId)
    return true
  }

  /** The message the log ends in, when nothing came back after it: only statuses, and stamps on steers (the boot stamps
   *  the ones left open). `stamped`: one of those is its own. */
  private endsUnread(sessionId: string): { by?: UserTextBy; stamped: boolean } | null {
    const stamps = new Set<string>()
    for (const { event } of this.store.lastEvents(sessionId, 32).reverse()) {
      if (event.type === 'user-text') return { by: event.by, stamped: !!event.steerId && stamps.has(event.steerId) }
      if (event.type === 'steer') stamps.add(event.steerId)
      else if (event.type !== 'status') return null
    }
    return null
  }

  /** Set by Work (work/home/calls.ts): what this computer waits for before a job's home can be asked, null for nothing. */
  jobWaits?: () => JobNotReady | null
  /** Threads whose job's home did not answer their last resume, until they are tried again. */
  private readonly jobHolds = new Map<string, { until: number; wait: JobNotReady; misses: number }>()
  /** Boots of `resumeStopped` and `focusBoot`: one its job's home cannot answer writes no error row (the resume goes
   *  back in line, the look leaves the thread as it was). */
  private readonly quietBoots = new Set<string>()
  /** Threads with reports parked for a wake while their job's home cannot be asked, and the look that lets them go. */
  private readonly jobReports = new Set<string>()
  private jobReportsTimer: ReturnType<typeof setTimeout> | null = null
  private wakeAfterJob(sessionId: string): void {
    this.jobReports.add(sessionId)
    this.jobReportsTimer ??= setTimeout(() => {
      this.jobReportsTimer = null
      const waiting = [...this.jobReports]
      this.jobReports.clear()
      if (this.closed) return
      for (const id of waiting) {
        const status = this.row(id)?.status
        // At work, queued or paused: its own settle or start takes them. At rest: now, or it waits again (`drainReports`).
        if (status === 'idle' || status === 'watching' || status === 'error' || status === 'stopped' || status === 'done') this.drainSettled(id)
      }
    }, JOB_LOOK_MS)
    this.jobReportsTimer.unref?.()
  }

  /**
   * What a thread that carries a job waits for before it can start (work/home/jobWait.ts), null for nothing and for any
   * other thread. Every start asks this one question (the scheduler's `admit` and pass, the boot resume, Start now), so
   * "LifeOS is not up yet" and "signed out" hold the turn with their words and never fail it.
   */
  jobWait(sessionId: string): JobNotReady | null {
    const meta = this.row(sessionId)
    if (!meta || !projectThread(meta)) return null
    const held = this.jobHolds.get(sessionId)
    if (held && held.until > Date.now()) return held.wait
    return this.jobWaits?.() ?? null
  }

  /** Threads `reviveBootFailures` put back, until their turn goes on; kept with the start they are owed (`OwedStart`). */
  private readonly revived = new Set<string>()

  /**
   * Builds before 2026-12-22 failed a job's thread whose turn a restart had cut when LifeOS was not connected in the
   * first second of the boot. At boot, before the resume: a thread whose log ends in exactly those rows (`starting` with
   * no message of anyone's before it, that error with no cause named, `error`) is owed its turn again. Any later row, a
   * Stop, another error or a turn someone's message opened leaves it alone.
   */
  reviveBootFailures(): string[] {
    const rows: ResumeAfterBootRow[] = []
    for (const s of this.store.listSessions({ archived: false })) {
      if (s.status !== 'error' || !projectThread(s) || this.stopMarked(s.id)) continue
      const tail = this.store.lastEvents(s.id, 5)
      const settled = (r?: EventRow): boolean => r?.event.type === 'status' && r.event.status === 'error'
      if (!settled(tail.at(-1))) continue
      while (settled(tail.at(-1))) tail.pop()
      const [before, started, failed] = tail.slice(-3)
      if (failed?.event.type !== 'error' || failed.event.message !== JOB_SIGN_IN || failed.event.stopped || failed.event.failure?.cause !== UNKNOWN_CAUSE) continue
      if (started!.event.type !== 'status' || started!.event.status !== 'starting' || before!.event.type === 'user-text') continue
      rows.push({ sessionId: s.id, recordedAt: started!.ts, lastUserSeq: this.store.lastUserTurnSeq(s.id), shutdownAt: started!.ts })
      this.revived.add(s.id)
    }
    this.store.recordResumeAfterBoot(rows)
    return rows.map((r) => r.sessionId)
  }

  /** A revived thread goes on: its line, its failure settled, and a word to the thread that heard it fail. */
  private saidRevived(sessionId: string): void {
    this.append(sessionId, { type: 'notice', kind: 'harness', message: 'Docket restarted while this thread worked; it carries on now' })
    if (this.storedContinuableError(sessionId)) this.append(sessionId, { type: 'errors-cleared' })
    const meta = this.row(sessionId)
    for (const id of new Set([meta?.parentId, meta?.masterId]))
      if (id && this.row(id)) this.holdNotice(id, `"${meta!.title}" (${sessionId}) failed when Docket restarted; it carries on now.`)
  }

  /** Every few seconds: a running (or starting) thread with no live harness
   *  behind it, for longer than the grace, reads stopped. That is a thread
   *  the boot found running with nothing recorded for it (a crash, a
   *  SIGKILL), a boot resume that never produced a handle, or a harness
   *  process that died without the driver settling the status. */
  startLivenessSweep(graceMs = HARNESS_GONE_GRACE_MS, everyMs = HARNESS_GONE_SWEEP_MS): void {
    this.livenessTimer = setInterval(() => whenLoopIdle(() => this.sweepLiveness(graceMs)), everyMs)
    this.livenessTimer.unref?.()
  }

  /** One pass of the liveness sweep; returns the threads it flipped to stopped. */
  sweepLiveness(graceMs = HARNESS_GONE_GRACE_MS, now = Date.now()): string[] {
    if (this.closed) return []
    const flipped: string[] = []
    // The index, copied: markStopped writes rows while this walks. A
    // watching row is a candidate too: its harness is idle behind background
    // work or an open batch, and one whose process died used to watch for
    // ever (no sweep looked, its reports re-parked on the dead handle).
    for (const s of [...this.indexOf().byId.values()]) {
      if (s.archived) continue
      const candidate =
        (s.status === 'running' || s.status === 'starting' || s.status === 'watching') &&
        !this.starting.has(s.id) &&
        !this.resumePending.has(s.id) &&
        !this.proofRunning.has(s.id) &&
        !(s.status === 'watching' && this.parked.has(s.id)) &&
        !this.store.movingTo(s.id)
      const handle = candidate ? this.handles.get(s.id) : undefined
      if (!candidate || (handle && handle.alive?.() !== false)) {
        this.harnessGoneSince.delete(s.id)
        continue
      }
      const since = this.harnessGoneSince.get(s.id)
      if (since === undefined) {
        this.harnessGoneSince.set(s.id, now)
        continue
      }
      if (now - since < graceMs) continue
      if (this.settleGoneHarness(s.id, now)) flipped.push(s.id)
    }
    return flipped
  }

  /** The harness behind a row is gone for good: the driver's word (its
   *  stream ended with the process and no turn was open, `DriverCtx.
   *  harnessGone`, at once) or the sweep's (no live handle past the grace,
   *  the fallback for a harness that dies without the driver noticing). A
   *  running or starting row reads stopped with its clock frozen; a master
   *  kept watching by its batch reads stopped too (Resume brings it back:
   *  the restart nudge, then watching again while the batch is open); any
   *  other row loses the dead handle (dropHandle: a thread watching its own
   *  background work settles idle, the work died with the process; an idle
   *  row stays as it is). A live handle behind the row, a replacement
   *  already booted, is left alone. True when it acted. */
  settleGoneHarness(sessionId: string, now = Date.now()): boolean {
    // A harness that dies while its boot is out with his Stop pending is that boot's to settle (it ends stopped,
    // `handleFor`): no crash row and no cut, so no recovery is owed.
    if (this.starting.has(sessionId) && this.stopBooting.has(sessionId)) return true
    const handle = this.handles.get(sessionId)
    if (handle && handle.alive?.() !== false) return false
    // Put down by an update's drain, on purpose: its row waits for the boot's resume, never read as a crash.
    if (!handle && this.updateParked.has(sessionId)) return false
    this.harnessGoneSince.delete(sessionId)
    const status = this.store.getSession(sessionId)?.status
    // Parked: no harness by the sweep's choice, and the wake resumes it.
    if (!handle && status === 'watching' && this.parked.has(sessionId)) return false
    if (status === 'running' || status === 'starting') {
      // A death in an open turn that no error reported is a turn cut short: on the books as one, so the host resumes
      // it as it would a dropped stream. Never under his Stop, and never over a failure already on file (that stop
      // stands).
      if (!this.stopping.has(sessionId) && !this.erroredTurns.has(sessionId) && !this.storedContinuableError(sessionId)) {
        this.append(sessionId, { type: 'error', message: 'The harness is gone: it ended mid-turn without a word' })
      }
      this.markStopped(sessionId, now)
    }
    else if (status === 'watching' && this.masterKeepsWatching(sessionId)) {
      this.markStopped(sessionId, now, 'The harness behind this master is gone; Resume brings it back')
    } else void this.dropHandle(sessionId)
    return true
  }

  /** The harness behind a running turn is gone for good: the row reads
   *  stopped with its working time frozen (Resume carries it on), the dead
   *  handle is dropped, and the transcript gets the line that says why. A
   *  watching row had no turn open: nothing is frozen, and Resume's clock
   *  starts at the resume. */
  private markStopped(sessionId: string, now: number, detail = 'The harness behind this turn is gone'): void {
    const meta = this.store.getSession(sessionId)
    if (!meta) return
    const handle = this.handles.get(sessionId)
    if (handle) {
      this.handles.delete(sessionId)
      void handle.dispose().catch(() => {})
    }
    this.denyPendingApprovals(sessionId)
    const frozen = meta.status === 'watching' ? 0 : Math.max(0, meta.busySince ? now - meta.busySince : (meta.frozenActiveElapsed ?? 0))
    this.append(sessionId, { type: 'status', status: 'stopped', detail })
    this.activities.delete(sessionId)
    this.watching.delete(sessionId)
    const next = this.store.updateSession(sessionId, {
      status: 'stopped',
      busySince: null,
      frozenActiveElapsed: frozen
    })
    if (next) this.notifyMeta(next)
  }

  private livenessTimer: ReturnType<typeof setInterval> | null = null

  /** Sessions a boot resume still owes a harness (resumeAfterBoot.ts): the
   *  liveness sweep leaves them alone while they wait their turn in the pool,
   *  and a shutdown meanwhile records them again. */
  readonly resumePending = new Set<string>()
  /** When a running thread was first seen with no harness behind it (the
   *  liveness sweep, startLivenessSweep): past the grace it reads stopped. */
  private readonly harnessGoneSince = new Map<string, number>()
  /** Synthetic turns from session.markStatus have no harness to lose. Isolated proofs only. */
  private readonly proofRunning = new Set<string>()

  /** At boot no harness handles exist, so a session persisted as waiting or
   *  watching is stale from a previous process — reset it, or the sidebar
   *  shows an approval nobody can give and background work that died with
   *  the process. A thread that waits on a question keeps waiting: the
   *  question is still his to answer, and the answer starts a turn with no
   *  harness behind the card (answer, answerByMessage, the flip to away;
   *  Stop dismisses it). The dead process also never wrote its closing status
   *  event, so refolds would see a forever-open turn: append the synthetic
   *  idle directly (none of append()'s live-session side effects — queue
   *  drain, parent supervision — belong at boot). A running or starting row
   *  is left as it is: the boot resume (resumeAfterBoot.ts) brings back the
   *  ones the shutdown recorded, and the liveness sweep flips the rest to
   *  stopped once the grace is up, so a crash mid-turn reads as what it is
   *  and offers Resume, instead of a quiet idle. */
  resetStaleStatuses(): void {
    const now = Date.now()
    for (const s of this.everyRow()) {
      // The host went down between a failure the limit resumer owns and the settle after it: the row still says
      // running. It is settled here, so the resumer, which waits for a thread at rest, can bring it back.
      if ((s.status === 'running' || s.status === 'starting') && this.resumer.rowOf(s.id) && this.storedContinuableError(s.id)) {
        this.appendStatus(s.id, 'idle')
        this.store.updateSession(s.id, { status: 'idle', busySince: null })
        continue
      }
      // The open-card record is rebuilt from the committed log at boot (the log is the truth): a crash between a
      // card's row and its record, or a wait from before the record was kept, leaves it right.
      const cut = s.status === 'running' || s.status === 'starting'
      if (s.status === 'waiting' || cut || this.store.getSetting(OPEN_CARDS_PREFIX + s.id) !== null) this.recoverOpenCards(s.id)
      // A death between a question's row and the Waiting status after it: the row still says running, and the question
      // is still his. It waits as a row that reached Waiting does, and the boot resume starts no turn under the card.
      if (cut && this.openQuestions(s.id).length) {
        this.appendStatus(s.id, 'waiting')
        this.store.updateSession(s.id, { status: 'waiting' })
        this.store.clearResumeAfterBoot([s.id])
        continue
      }
      if (s.status === 'watching' || (s.status === 'waiting' && !this.openQuestions(s.id).length)) {
        // A thread that waited on its own commands: they died with the host and nothing of them will wake it. It
        // joins the boot resume with a nudge that says so (`lostWork`), where it used to sit idle until its
        // master or the person noticed (a median of eight minutes on the box, and far longer at night).
        if (s.status === 'watching' && !s.archived) {
          const lost = this.store.lastBackgroundLabels(s.id)
          if (lost.length) {
            this.lostWatches.set(s.id, lost)
            if (!this.store.listResumeAfterBoot().some((r) => r.sessionId === s.id))
              this.store.recordResumeAfterBoot([{ sessionId: s.id, recordedAt: now, lastUserSeq: null, shutdownAt: null }])
          }
        }
        this.appendStatus(s.id, 'idle')
        this.store.updateSession(s.id, { status: 'idle', busySince: null })
      }
    }
    // A successor's first row stored before the restart and the old master's archive cut by it: finished now.
    this.finishFollowedArchives()
    this.dropUnbriefed()
  }

  /** Decorated sessions: the unarchived ones by default, the archived ones
   *  with `archived: true`, all of them with `archived: undefined`. The
   *  index that decorates is always built over every row, so a child of an
   *  archived root still decorates right. */
  list(opts: ListOptions = { archived: false }): SessionMeta[] {
    return timed('registry.list', () => {
      const index = this.indexOf()
      return this.decorateAll(this.listRaw(opts, index), index)
    })
  }

  /** The rows alone, newest first, off the maintained index: no table read,
   *  no decoration. The remote list pages these before decorating the page;
   *  the archive sweep and the port sweep read them as they are. */
  listRaw(opts: ListOptions = { archived: false }, index: SessionIndex = this.indexOf()): SessionMeta[] {
    const rows: SessionMeta[] = []
    for (const s of opts.ids ? this.familyRows(opts.ids, index) : index.byId.values()) {
      // A sister is no thread of any list unless asked by name (docs/agents/sister.md).
      if (!opts.sisters && this.store.sisterOf(s.id)) continue
      // A model-test attempt is on no list of his (modelTests/fence.ts): the runner reads its own rows by id.
      if (!opts.trials && isTrial(s.id)) continue
      if ((opts.archived === undefined || s.archived === opts.archived) && (opts.projectId === undefined || s.projectId === opts.projectId) && (opts.scope === undefined || s.scope === opts.scope) && (!opts.job || carriesJob(s))) rows.push(s)
    }
    if (opts.sort === false) return rows
    return rows.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  /** The rows a window reads beside these threads: each one's whole tree, and the masters above that. None for a thread
   *  that no list of his holds (`listRaw`), so its family says nothing of it. */
  private familyRows(ids: readonly string[], index: SessionIndex): Iterable<SessionMeta> {
    const rows = new Set<SessionMeta>()
    const roots = new Set<string>()
    for (const id of ids) {
      if (!index.byId.has(id) || this.store.sisterOf(id) || isTrial(id)) continue
      const root = this.rootSessionOf(id)
      if (roots.has(root)) continue
      roots.add(root)
      for (const row of this.sessionTree(root)) rows.add(row)
      const above = new Set<SessionMeta>()
      for (let up = index.byId.get(root); up?.masterId; ) {
        up = index.byId.get(up.masterId)
        if (!up || above.has(up)) break
        above.add(up)
        rows.add(up)
      }
    }
    return rows
  }

  /** Decorate rows together: one index, and each family's tree summarised once. */
  decorateAll(rows: readonly SessionMeta[], index: SessionIndex = this.indexOf()): SessionMeta[] {
    const trees = new Map<string, RootTreeSummary>()
    return rows.map((s) => this.decorate(s, index, trees))
  }

  /** One decorated session — the lookup-by-id every caller used to do
   *  with list().find(), which decorated all n sessions to read one. */
  get(sessionId: string): SessionMeta | null {
    const index = this.indexOf()
    const meta = index.byId.get(sessionId)
    return meta ? this.decorate(meta, index) : null
  }

  /** The row as the index holds it, undecorated: for a read of its parent, scope or workspace. `get` decorates, and a
   *  Work root's decoration reads the Outbox, so a walk up the parents through `get` inside an Outbox read re-entered
   *  it once per item and held the loop for minutes (docs/agents/work-outbox.md "What a press costs the host"). */
  rowOf(sessionId: string): SessionMeta | null {
    return this.indexOf().byId.get(sessionId) ?? null
  }

  /** A session's direct children as the index holds them, undecorated, archived ones too: for a walk down a
   *  thread's subagents that reads each one's status alone (eta/host.ts `agentsDue`). */
  childRows(parentId: string): readonly SessionMeta[] {
    return this.indexOf().byParent.get(parentId) ?? []
  }

  /** Whether this host shows the id: a row of the index, so not a move's
   *  tombstone or a landing still hidden (what `session.list` lists). */
  knows(sessionId: string): boolean {
    return this.indexOf().byId.has(sessionId)
  }

  /** Live helpers (not the attempt itself) of one model-test attempt: its setting caps them (modelTests/fence.ts `trialHolds`). */
  private liveTrialHelpers(attemptId: string): number {
    let n = 0
    for (const id of this.liveIds()) {
      const row = this.indexOf().byId.get(id)
      if (row?.parentId && trialAttemptOf(id) === attemptId) n++
    }
    return n
  }

  /** Real threads waiting for a slot on this host: model-test attempts are never real work (modelTests/runner.ts yields to these). */
  realQueued(): number {
    let n = 0
    for (const s of this.indexOf().queued.values()) if (!isTrial(s.id)) n++
    return n
  }

  /** A parent's direct children, decorated. */
  childrenOf(parentId: string): SessionMeta[] {
    const index = this.indexOf()
    return this.store.childrenOf(parentId).map((s) => this.decorate(s, index))
  }

  /** The lookups decorate(), the scheduler, the liveness sweep and the
   *  batch read (sessionIndex.ts): built once, then kept current by every
   *  row the store writes, so a context tick or a status change patches one
   *  row instead of re-reading the table (3-4 ms on a 3k-session table, and
   *  a running fleet changed rows 175 times a second). Built again only
   *  when the store bumps its version (a move's raw writes). */
  private indexCache: { version: number; index: SessionIndex } | null = null
  private indexOf(sessions?: SessionMeta[]): SessionIndex {
    const version = this.store.sessionsVersion
    if (this.indexCache?.version === version) return this.indexCache.index
    this.roots.clear()
    const index = buildSessionIndex(sessions ?? this.store.listSessions())
    this.indexCache = { version, index }
    return index
  }

  /** The rows `store.listSessions()` would give (archived, cold, sister and trial ones too), off the index: no read of
   *  the table. In no order. Ask again after an await, and never change a row: the index shares them. */
  private everyRow(): SessionMeta[] {
    return [...this.indexOf().byId.values()]
  }

  /** The unarchived root threads of a master, decorated, oldest first
   *  (batch.ts batchChildren): read off the index's byMaster, never the table. */
  batchChildren(masterId: string): SessionMeta[] {
    const index = this.indexOf()
    return (index.byMaster.get(masterId) ?? [])
      .filter((s) => !s.archived)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((s) => this.decorate(s, index))
  }

  /** Whether a master has any thread `batchChildren` would list, with none decorated (batch.ts `open`). */
  hasBatchChildren(masterId: string): boolean {
    return (this.indexOf().byMaster.get(masterId) ?? []).some((s) => !s.archived)
  }

  /** The same root threads with the archived ones, as their rows stand (no decoration): the run plan follows a thread
   *  past its archive (runPlan/). */
  batchRows(masterId: string): readonly SessionMeta[] {
    return this.indexOf().byMaster.get(masterId) ?? []
  }

  /** Was this session running a disk-writing tool at ts (with grace for
   *  writes that flush just after the result)? Livediff's ownership probe. */
  diskActiveAt(sessionId: string, ts: number): boolean {
    const calls = this.diskToolCalls.get(sessionId)
    if (!calls) return false
    for (const closed of calls.values()) {
      if (closed === null || ts <= closed + DISK_TOOL_GRACE_MS) return true
    }
    return false
  }

  /** Roots already walked: a thread's parent chain never changes. Cleared
   *  when a row leaves the index or the index is read again. */
  private roots = new Map<string, string>()

  /** Root thread of a subagent chain — the board that displays its work.
   *  Asked on every appended row (the notifier, every meta push of a
   *  subagent): walked once over the index, then remembered. */
  rootSessionOf(sessionId: string): string {
    const known = this.roots.get(sessionId)
    if (known !== undefined) return known
    const index = this.indexOf()
    let cur = index.byId.get(sessionId)
    if (!cur) return sessionId
    for (let hops = 0; cur.parentId && hops < 20; hops++) {
      const parent: SessionMeta | undefined = index.byId.get(cur.parentId)
      if (!parent) break
      cur = parent
    }
    this.roots.set(sessionId, cur.id)
    return cur.id
  }

  /** A thread's parent off the index, never the table (focus.ts). */
  parentOf(sessionId: string): string | null {
    return this.row(sessionId)?.parentId ?? null
  }

  /** A root thread's master off the index; null for a subagent or a thread in no batch. */
  masterOf(sessionId: string): string | null {
    const row = this.row(sessionId)
    return row && !row.parentId ? (row.masterId ?? null) : null
  }

  /** The stored row, from the index: no SELECT (the append path, get()). */
  private row(sessionId: string): SessionMeta | null {
    return this.indexOf().byId.get(sessionId) ?? null
  }

  /** The thread's current task tally: the warm fold if append() has
   *  touched it this process, else the persisted row, else (not swept
   *  yet) none. Never reads the event log. */
  private tasksOf(sessionId: string): TaskTally | null {
    const warm = this.todoFolds.get(sessionId)
    return warm ? tallyOf(warm) : (this.folds.get(sessionId)?.tasks ?? null)
  }

  /** The thread's current task list for a master's board (boardDigest.ts):
   *  the warm fold, else the stored snapshot (revived once per row). Never
   *  reads the event log. */
  todoListOf(sessionId: string): readonly { status: string; name: string }[] | null {
    const warm = this.todoFolds.get(sessionId)
    if (warm) return warm.list
    const fold = this.folds.get(sessionId)
    if (!fold?.todo) return null
    const cached = this.revivedTodos.get(fold)
    if (cached !== undefined) return cached
    const list = reviveTodo(fold.todo)?.todo.list ?? null
    this.revivedTodos.set(fold, list)
    return list
  }

  private revivedTodos = new WeakMap<FoldRow, { status: string; name: string }[] | null>()

  /** The thread's active goal, from its persisted fold row. */
  private goalOf(sessionId: string): GoalState {
    return this.folds.get(sessionId)?.goal ?? null
  }

  /** Whether stored work still ends in an uncleared, unsuperseded error. */
  private storedContinuableError(sessionId: string): boolean {
    return this.folds.get(sessionId)?.canContinue ?? false
  }

  /** Whether the user can still recover this session. Work that is moving
   *  again — restarted by hand, by its parent, or by a queued message —
   *  never advertises failure, even before its first new event lands. The
   *  stored fold is untouched, so an error nothing superseded comes back
   *  if the session settles without producing anything. A watching thread
   *  (background tasks, a master's open batch) is between turns: its failed
   *  last turn can be picked back up. */
  private canContinueError(meta: SessionMeta): boolean {
    if (LIVE_STATUSES.has(meta.status) && meta.status !== 'watching') return false
    return this.storedContinuableError(meta.id)
  }

  /** Where a session's report and angle files live: the workspace root (the
   *  repo's main checkout), so they outlive a worktree project's teardown and
   *  every project of the repo can cite them. A loose session uses its
   *  workspace's path, else its cwd. A marked code thread (inside the Work
   *  fence) writes its own in its own checkout, never the repo's shared
   *  reports folder, which every code thread's project context lists (A R9-S5);
   *  a Work thread's root is its job's folder, already inside the fence. */
  reportsRootFor(meta: Pick<SessionMeta, 'projectId' | 'workspaceId' | 'cwd' | 'scope' | 'linkFrom'>): string {
    if (fencedSession(meta) && meta.scope !== 'work') return meta.cwd
    return this.sharedReportsRootFor(meta)
  }

  /** The repo's shared reports root, the one a project context lists. */
  sharedReportsRootFor(meta: Pick<SessionMeta, 'projectId' | 'workspaceId' | 'cwd'>): string {
    const project = meta.projectId ? this.store.getProject(meta.projectId) : null
    const workspaceId = project?.workspaceId ?? meta.workspaceId
    const ws = workspaceId ? this.store.listWorkspaces().find((w) => w.id === workspaceId) : null
    return ws?.path ?? meta.cwd
  }

  /** The repos a thread may work in beside its own folder: those it opened, then those of the threads above it. */
  reposOpen(sessionId: string): SessionRepo[] {
    const meta = this.store.getSession(sessionId)
    return meta ? reposOpenTo(meta, (id) => this.store.getSession(id)) : []
  }

  /** What a thread that opened a repo reads of it, once: what a thread started there has from its first message, the
   *  repo's own instruction files, then the project's house rules, journal and past threads. A repo with no project
   *  has its files alone. */
  repoBriefOf(sessionId: string, repo: SessionRepo): string {
    const meta = this.store.getSession(sessionId)
    if (!meta) return ''
    const project = repo.projectId ? this.store.getProject(repo.projectId) : null
    return [this.repoFilesOf(meta, repo), ...(project ? [this.repoRulesOf(meta, repo), this.contextOf(meta, project, this.store.rootsOfProject(project.id), true)] : [])].filter(Boolean).join('\n\n')
  }

  /** The repo's CLAUDE.md or AGENTS.md by path. A job that keeps its own rules (Purdue) is given none of a repo's tier, here as at its start. */
  private repoFilesOf(meta: SessionMeta, repo: SessionRepo): string | null {
    return ownRulesAtStart(meta) ? null : repoFilesNotice(repo.cwd, meta.provider)
  }

  private repoRulesOf(meta: SessionMeta, repo: SessionRepo, helper = false): string | null {
    const rules = repo.projectId
      ? houseRules({ store: this.store, projectId: repo.projectId, title: meta.title, workspaceProjectRules: (row) => this.workspaceProject?.(row, meta)?.rules })
      : null
    return rules && `## House rules of this repo\n\n${helper ? 'The thread that opened this checkout rebases and lands it: skip those steps, and any that makes a worktree.' : 'You already have a checkout of your own: skip a step that makes one.'}\n\n${rules}`
  }

  /** The `<project-context>` block of a project as this thread may read it. */
  private contextOf(meta: SessionMeta, project: ProjectMeta, siblings: SessionMeta[], opened = false): string {
    const ws = this.store.listWorkspaces().find((w) => w.id === project.workspaceId)
    // The repo's own row goes by the repo's name: a repo is one project (docs/agents/one-docket.md).
    const row = ws ? namedRows([project], ws)[0]! : project
    return projectContext(
      meta,
      row,
      row === project ? (ws?.name ?? null) : null,
      siblings,
      this.sharedReportsRootFor({ projectId: project.id, workspaceId: project.workspaceId, cwd: project.cwd }),
      (id) => {
        const s = this.store.getSession(id)
        return !!s && fencedSession(s) && !(fencedSession(meta) && oneJob(meta, s))
      },
      opened
    )
  }

  /** The explicit pin that applies to a thread (its project's, else its workspace's). */
  pinOf(meta: SessionMeta): ResolvedPin | null {
    const project = meta.projectId ? this.store.getProject(meta.projectId) : null
    const workspaceId = project?.workspaceId ?? meta.workspaceId
    const workspace = workspaceId ? (this.store.listWorkspaces().find((w) => w.id === workspaceId) ?? null) : null
    return resolvePin(meta, project, workspace)
  }

  /** The gateway refused a thread's request upstream: kept for the next
   *  error row's classification (a 401 token_expired on a non-owner
   *  instance, a 429), while it is fresh. */
  noteRefusal(sessionId: string, refusal: GatewayRefusal): void {
    this.refusals.set(sessionId, { ...refusal, ts: Date.now() })
  }

  private takeRefusal(sessionId: string): GatewayRefusal | null {
    const r = this.refusals.get(sessionId)
    if (!r) return null
    this.refusals.delete(sessionId)
    if (Date.now() - r.ts > REFUSAL_FRESH_MS) return null
    const { ts: _ts, ...refusal } = r
    return refusal
  }

  /** The host's verdict on an error row: the harness's words, the gateway's
   *  last refusal and the routing (is the account still on file, does the
   *  catalog offer the model), stamped once so every surface reads it. */
  private classify(sessionId: string, event: Extract<AgentEvent, { type: 'error' }>): Failure {
    const meta = this.store.getSession(sessionId)
    const provider = meta?.provider ?? 'claude'
    const account = meta?.account ?? null
    const model = meta?.model ?? null
    const listed = model ? CATALOG[provider]?.models.some((m) => m.id === model) : false
    const gateway = this.takeRefusal(sessionId)
    const picked = pickedProviderOf(provider, model)
    return classifyFailure({
      message: event.message,
      provider,
      model,
      account,
      accountKnown: account && picked ? (this.accountKnown?.(picked, account) ?? null) : null,
      limit: stopLimitOf(provider, event.limit, gateway?.limit),
      // A row the catalog lists but hides here (minCodexVersion) is unavailable; a model it never listed is not ours to judge.
      modelVisible: !listed || visibleModels(provider).some((m) => m.id === model),
      gateway,
      // Asked of the account the provider refused, when the gateway saw it.
      roomElsewhere: () => (picked ? (this.limits?.roomElsewhere?.(picked, model, gateway?.account ?? account) ?? null) : null),
      opensAt: () => (picked ? (this.limits?.opensAt?.(picked, model) ?? null) : null),
      plan: () => (picked ? (this.limits?.planOf?.(picked, gateway?.account ?? account) ?? null) : null)
    })
  }

  /** The failure card's "Route automatically": forget the thread's sticky
   *  account and the sign-in row's filter, take the best account for its
   *  model now (a dead one is out of routing), and if that is somewhere
   *  new drop the harness so the next send respawns there (a watching
   *  thread's at its next turn start, so its background work runs on until
   *  then). Answers where the thread landed and whether it moved. `pick` is
   *  his choice of a Google account for an Antigravity thread under no pin
   *  (docs/agents/antigravity.md "Holding and switching"): the thread keeps it from its next start. */
  async reroute(sessionId: string, pick?: string): Promise<{ account: string | null; moved: boolean }> {
    const meta = this.store.getSession(sessionId)
    if (!meta) throw new Error(`unknown session ${sessionId}`)
    if ((LIVE_STATUSES.has(meta.status) && meta.status !== 'watching') || this.starting.has(sessionId)) throw new Error('the thread is still working')
    const before = meta.account ?? null
    this.signIns.delete(sessionId)
    if (pick !== undefined) {
      const picked = pickedProviderOf(meta.provider, meta.model)
      if (!picked || !isHeldProvider(picked)) throw new Error('only an Antigravity thread takes a picked account')
      if (this.accountKnown?.(picked, pick) !== true) throw new Error(`no Google account ${pick} on this computer`)
      if (this.pinOf(meta)) throw new Error('a pin applies to this thread: change the pin instead')
      this.setAccount(sessionId, pick)
    } else this.expectAccount(sessionId, { fresh: true, rescore: true })
    const after = this.store.getSession(sessionId)?.account ?? null
    const moved = after !== before
    if (moved && meta.status === 'watching') this.pendingReboot.add(sessionId)
    else if (moved) await this.dropHandle(sessionId)
    if (moved) this.releaseCapHold(sessionId, { drain: true })
    return { account: after, moved }
  }

  /**
   * The account a thread's next request will spend from: the row's (the
   * gateway keeps it current), else what the router would choose now for
   * an unscoped start. Only Claude and Codex ride the gateway.
   */
  private preconnectFor(meta: SessionMeta): void {
    if (!this.preconnect || (meta.provider !== 'claude' && meta.provider !== 'codex')) return
    const account = meta.account ?? this.limits?.routeFor(meta, this.pinOf(meta)).current ?? null
    this.preconnect(meta.provider, account)
  }

  /**
   * The composer of an idle thread gained focus: a turn may follow. A live
   * turn already holds its socket. With `boot` (the person's own pointer or
   * keystroke in the composer), a thread whose harness is down boots it now
   * (focusBoot), so the send finds it live.
   */
  preconnectIdle(sessionId: string, opts: { boot?: boolean } = {}): boolean {
    const meta = this.store.getSession(sessionId)
    if (!meta) throw new Error(`unknown session: ${sessionId}`)
    if (meta.status === 'running' || meta.status === 'starting' || meta.status === 'waiting') return false
    this.preconnectFor(meta)
    if (opts.boot) this.focusBoot(meta)
    return true
  }

  /**
   * Boot an idle thread's harness ahead of its send, as an eager create
   * does: the handle lands idle and writes nothing to the transcript, and
   * reclaimIdle may put it down like any idle handle. Only for an idle or
   * done thread with no harness up or booting, not archived or moving, once
   * per FOCUS_BOOT_EVERY_MS per thread, and only while the scheduler has
   * room (under the cap — skipped for a sister since she holds no running
   * slot — with nothing queued, line unheld, and memory clear). Answers
   * whether it booted.
   */
  focusBoot(meta: SessionMeta): boolean {
    const id = meta.id
    if (meta.archived || (meta.status !== 'idle' && meta.status !== 'done')) return false
    if (this.handles.has(id) || this.starting.has(id) || this.store.movingTo(id)) return false
    // Its job's home cannot be asked yet: a boot nobody asked for never writes that on the thread.
    if (this.jobWait(id)) return false
    const now = Date.now()
    const last = this.focusBoots.get(id)
    if (last !== undefined && now - last < FOCUS_BOOT_EVERY_MS) return false
    const isSister = this.store.sisterOf(id) !== null
    if (!this.scheduler.hasRoom({ ignoreCap: isSister })) return false
    this.focusBoots.set(id, now)
    this.focusBooted.add(id)
    this.quietBoots.add(id)
    void this.handleFor(id)
      .catch(() => this.focusBooted.delete(id))
      .finally(() => this.quietBoots.delete(id))
    return true
  }

  /** Warm the upstream TLS connection for a sister's resolved model before her first question exists. */
  preconnectSister(runsOn: { provider: string; model: string }, master: Pick<SessionMeta, 'projectId' | 'workspaceId'>): void {
    if (!this.preconnect || (runsOn.provider !== 'claude' && runsOn.provider !== 'codex')) return
    const meta = {
      provider: runsOn.provider,
      model: runsOn.model,
      projectId: master.projectId ?? null,
      workspaceId: master.workspaceId ?? null,
      account: null,
      updatedAt: Date.now()
    } as unknown as SessionMeta
    const account = this.limits?.routeFor(meta, this.pinOf(meta), { fresh: true }).current ?? null
    this.preconnect(runsOn.provider, account)
  }

  /**
   * An unsent draft's composer gained focus: no thread exists yet (the
   * draft is the renderer's), so the socket is the one the router would
   * pick for a fresh thread of that project and model (its project's and
   * workspace's pins), and the warm shapes in its folder are kept another
   * retire period. Answers whether it was asked.
   */
  preconnectDraft(draft: { provider: string; model: string; projectId: string }): boolean {
    const project = this.store.getProject(draft.projectId)
    if (!project) throw new Error(`unknown project: ${draft.projectId}`)
    if (draft.provider !== 'claude' && draft.provider !== 'codex') return false
    const meta = { provider: draft.provider, model: draft.model, projectId: project.id, workspaceId: project.workspaceId, account: null, updatedAt: Date.now() } as unknown as SessionMeta
    const account = this.limits?.routeFor(meta, this.pinOf(meta), { fresh: true }).current ?? null
    this.preconnect?.(draft.provider, account)
    touchWarm(project.cwd)
    return true
  }

  /** The gateway (or a text-path failover) moved a thread: its row follows. */
  /** The thread's account, as the row has it; whether that changed the row. */
  setAccount(sessionId: string, account: string | null): boolean {
    // Landing elsewhere lifts the sign-in row's filter; coming back to the
    // same dead account (nothing else had room) does not.
    if (this.signIns.get(sessionId) !== account) this.signIns.delete(sessionId)
    const meta = this.store.getSession(sessionId)
    if (!meta || (meta.account ?? null) === account) return false
    const next = this.store.setSessionAccount(sessionId, account)
    if (next) this.notifyMeta(next)
    return !!next
  }

  /**
   * The gateway had nothing to route a thread's request under: its account's
   * sign-in is dead (401) and no other account has room. One row names the
   * account; the harness's own wording for the same 401 ("workspace routing
   * discovery unauthorized (401)") is dropped while the thread stays there.
   */
  signInNeeded(sessionId: string, account: string): void {
    if (this.signIns.get(sessionId) === account) return
    this.signIns.set(sessionId, account)
    this.append(sessionId, { type: 'error', message: `Aliax account ${account} needs sign-in` })
  }

  /** The account a thread is expected to spend from, computed ahead of its
   *  spawn so its row shows it at once: the pin that applies, else the
   *  sticky current account while it has room, else the best account for
   *  its model. The same pick the spawn makes; it becomes the sticky input
   *  to that spawn, and the gateway corrects the row when traffic lands
   *  elsewhere. `fresh` drops the sticky account (a model change: the
   *  prompt cache is per model, so nothing is kept by staying) and takes
   *  the best pick for the model. An empty snapshot (no accounts known
   *  yet) changes nothing. */
  expectAccount(sessionId: string, opts?: RouteOptions): void {
    const meta = this.store.getSession(sessionId)
    if (!meta || !this.limits || !pickedProviderOf(meta.provider, meta.model)) return
    const pin = this.pinOf(meta)
    const { current, vanished } = this.limits.routeFor(meta, pin, opts)
    if (vanished) this.accountGone(meta, pin, vanished)
    // A vanished sticky account with nothing picked yet clears the row: the chip says Auto.
    if (current || vanished) this.setAccount(sessionId, current)
  }

  /**
   * The thread's pinned or sticky account is no longer on this host (deleted
   * here, or dropped on its owner's word, remote/accountSync.ts): the pin at
   * its level loses that provider, so every thread under it routes
   * automatically from now on, and the thread gets one plain row saying so,
   * once per account. The next send respawns under the new route (the pin
   * the harness was spawned with no longer applies).
   */
  private accountGone(meta: SessionMeta, pin: ResolvedPin | null, vanished: { pin?: string; sticky?: string }): void {
    const provider = pickedProviderOf(meta.provider, meta.model)
    if (vanished.pin && pin && pin.name === vanished.pin && provider) {
      if (pin.level === 'project' && meta.projectId) {
        const project = this.store.getProject(meta.projectId)
        if (project?.accountPins?.[provider] === pin.name) {
          const { [provider]: _gone, ...rest } = project.accountPins
          this.store.setProjectAccounts(meta.projectId, rest)
          this.notifyCatalog('projects')
        }
      } else if (pin.level === 'workspace') {
        const workspaceId = (meta.projectId ? this.store.getProject(meta.projectId)?.workspaceId : null) ?? meta.workspaceId
        const workspace = workspaceId ? this.store.listWorkspaces().find((w) => w.id === workspaceId) : null
        if (workspace?.accountPins?.[provider] === pin.name) {
          const { [provider]: _gone, ...rest } = workspace.accountPins
          this.store.setWorkspaceAccounts(workspace.id, rest)
          this.notifyCatalog('workspaces')
        }
      }
    }
    const name = vanished.pin ?? vanished.sticky
    if (!name || this.accountsGone.get(meta.id) === name) return
    this.accountsGone.set(meta.id, name)
    // No clock in the words: the host's zone is not his, and the row carries its own time.
    this.append(meta.id, { type: 'notice', kind: 'account-gone', account: name, message: `Account ${name} is gone from this host; routing automatically from here` })
    console.log(`[accounts] ${meta.id}: account ${name} is gone from this host${vanished.pin ? ' (pin cleared)' : ''}; routing automatically`)
  }

  /** Threads with a live status right now (the stall log's `running=`). */
  runningCount(): number {
    let n = 0
    for (const s of this.indexOf().byId.values()) if (LIVE_STATUSES.has(s.status)) n++
    return n
  }

  /** Live threads per account for a provider: running, watching, or still
   *  starting. What the account picker spreads new threads by. Walks only
   *  the threads holding a process: a live status never outlives its
   *  handle, and refreshAccounts asks this once per open thread, so a
   *  whole-table read here re-read 3k rows 1.8k times per snapshot. */
  liveLoad(provider: AccountProvider): Record<string, number> {
    const load: Record<string, number> = {}
    for (const id of new Set([...this.handles.keys(), ...this.starting.keys()])) {
      const s = this.store.getSession(id)
      if (!s || s.archived || routedProviderOf(s.provider, s.model) !== provider || !s.account) continue
      if (!LIVE_STATUSES.has(s.status) && !this.starting.has(s.id)) continue
      load[s.account] = (load[s.account] ?? 0) + 1
    }
    return load
  }

  /** An account left this computer (a given grant dropped, devices/given.ts): every thread holding a
   *  process on it is put down at its next turn start (rebootIfStale), never mid-turn, and re-picks then.
   *  Answers how many were marked. */
  rebootOnAccount(provider: AccountProvider, account: string): number {
    let marked = 0
    for (const id of this.handles.keys()) {
      const s = this.store.getSession(id)
      if (!s || s.account !== account || pickedProviderOf(s.provider, s.model) !== provider) continue
      if (this.rebootAtNextTurn(id)) marked++
    }
    return marked
  }

  /**
   * A given account dropped (Stop, Remove, a manifest that leaves it out): every handle on it ends now,
   * a turn in flight stopped first, so a harness that holds the credential in memory (Muse's serve)
   * lets go of it before the drop is acked (F13). The thread resumes on another account at its next send.
   */
  async endOnAccount(provider: AccountProvider, account: string): Promise<number> {
    let ended = 0
    for (const id of [...this.handles.keys()]) {
      const s = this.store.getSession(id)
      if (!s || s.account !== account || pickedProviderOf(s.provider, s.model) !== provider) continue
      if (LIVE_STATUSES.has(s.status) && s.status !== 'watching') await this.interrupt(id).catch(() => {})
      this.pendingReboot.delete(id)
      this.kindReboot.delete(id)
      await this.dropHandle(id, { orphan: true })
      ended++
    }
    return ended
  }

  /** Keep a thread's shown account the one its next send will use. With
   *  no live process it re-picks fresh: the best account for its model now,
   *  unless a large context is still cached on its own (accountScore.ts
   *  `holdsCache`: the cache is the provider's and outlives the process).
   *  With a process the sticky pick
   *  stands while it has room and is not outclassed (an Opus thread on an
   *  account whose Fable window came back leaves it for one whose Fable
   *  window is spent — chooseAccount); when it moved the process is
   *  dropped so the next send respawns under the new account (resume keeps
   *  the conversation; the prompt cache is lost). A thread mid-turn is
   *  left alone: the gateway moves that one itself. */
  refreshAccount(sessionId: string, load?: (provider: AccountProvider) => Record<string, number>): void {
    const meta = this.store.getSession(sessionId)
    const routed = meta ? pickedProviderOf(meta.provider, meta.model) : null
    if (!meta || meta.archived || !routed) return
    const fold = this.folds.get(sessionId)
    const failure = fold?.failure
    let failureMoved = false
    if (failure && (failure.kind === 'rate_limited' || failure.kind === 'quota')) {
      const room = this.limits?.roomElsewhere?.(routed, meta.model ?? null, failure.account) ?? null
      // When the model is back moves with the picture too (a fresh poll, another account's reset), and so does what the limits strip reads.
      const read = failure.limit ? this.limitNow(meta, failure.limit) : null
      const limit = read && !sameLimit(read, failure.limit!) ? { limit: read } : null
      if ((room !== null && room !== failure.roomElsewhere) || limit) {
        this.putFold({ ...fold!, failure: { ...failure, ...(room !== null ? { roomElsewhere: room } : {}), ...limit } })
        failureMoved = true
      }
    }
    if (this.capHolds.has(sessionId) && (
      this.limits?.hasRoom?.(routed, meta.model ?? null, meta.account ?? null) === true ||
      // A Google account's room elsewhere counts only where the thread may move there (roomNow).
      (routed === 'antigravity' ? this.roomNow(meta) === true : this.limits?.roomElsewhere?.(routed, meta.model ?? null, meta.account ?? null) === true)
    )) {
      this.expectAccount(sessionId, { fresh: true, load: load?.(routed) })
      this.releaseCapHold(sessionId, { drain: true })
    }
    // Watching threads may own background work: keep the process until its next send.
    if (LIVE_STATUSES.has(meta.status) || this.starting.has(sessionId)) {
      if (failureMoved) this.notifyMeta(this.store.getSession(sessionId) ?? meta, 'accounts')
      return
    }
    const live = this.handles.has(sessionId)
    this.expectAccount(sessionId, { fresh: !live, load: load?.(routed) })
    if (failureMoved) this.notifyMeta(this.store.getSession(sessionId) ?? meta, 'accounts')
    if (live && (this.store.getSession(sessionId)?.account ?? null) !== (meta.account ?? null)) {
      void this.dropHandle(sessionId)
    }
  }

  /** Every open thread: at boot (once the accounts service knows any
   *  account) and whenever the snapshot changes, so coming back to a
   *  thread never shows a stale pick. */
  refreshAccounts(changed: PickableChange | null = null): void {
    // Room moved: the stops waiting on it get a look now, not at the next tick.
    this.resumer.kick()
    if (!changed) {
      this.expectAccountsUnder(() => true)
      return
    }
    // Only the threads the moved accounts touch: those on one of them, and
    // those with no account yet; every thread of a provider whose pin moved.
    // A window reset at the clock hour once re-picked every unarchived
    // thread at once (4,000 metas in a second, nine of nine storms).
    const match = (s: SessionMeta): boolean => {
      const routed = routedProviderOf(s.provider, s.model)
      const names = routed ? changed[routed] : undefined
      if (!names) return false
      return names === 'all' || !s.account || names.has(s.account) || this.capHolds.has(s.id)
    }
    void this.expectAccountsSliced(match)
  }

  /** The pass in slices behind the loop: each slice is written and pushed
   *  (tagged `accounts`), then the loop gets a turn before the next. */
  private async expectAccountsSliced(match: (meta: SessionMeta) => boolean, slice = REFRESH_SLICE): Promise<void> {
    if (this.closed) return
    const rows = [...this.indexOf().byId.values()].filter((s) => !s.archived && match(s))
    for (let i = 0; i < rows.length; i += slice) {
      if (this.closed) return
      this.expectAccountsOver(rows.slice(i, i + slice))
      if (i + slice < rows.length) await yieldUntilIdle()
    }
  }

  /** A scope pin changed: threads under it show their new pick now. */
  private expectAccountsUnder(match: (meta: SessionMeta) => boolean): void {
    this.expectAccountsOver([...this.indexOf().byId.values()].filter((s) => !s.archived && match(s)))
  }

  /** Re-pick these rows. The live load is read once per provider for the
   *  whole pass: refreshing a thread never changes it (live threads are
   *  skipped), and reading it per thread made a pass cost threads × live
   *  threads. 224 idle threads re-picked on every snapshot once held the
   *  loop 2.2 s: the pass runs only when the pickable set moved (index.ts)
   *  and notifies once it is written. */
  private expectAccountsOver(rows: readonly SessionMeta[]): void {
    const loads = new Map<AccountProvider, Record<string, number>>()
    const load = (provider: AccountProvider): Record<string, number> => {
      let l = loads.get(provider)
      if (!l) loads.set(provider, (l = this.liveLoad(provider)))
      return l
    }
    const outer = this.deferredMeta
    const deferred = (this.deferredMeta ??= new Map())
    try {
      for (const s of rows) this.refreshAccount(s.id, load)
    } finally {
      if (!outer) {
        this.deferredMeta = null
        for (const meta of deferred.values()) this.notifyMeta(meta, 'accounts')
      }
    }
  }

  /** A thread's error named a usage limit: ask for the next account now
   *  (the poll runs while the turn winds down). One switch per session per
   *  limit event. The switch moves the thread; continuing it is the
   *  resumer's (limitResume.ts), which waits for this to land. */
  private onLimitError(sessionId: string, window: LimitWindow, refused: string | null = null): void {
    if (window === 'transient' || !this.limits || this.limited.has(sessionId)) return
    // A sister's answer cut by a limit is not resumed by the host: he asks again.
    if (this.store.sisterOf(sessionId)) return
    const meta = this.store.getSession(sessionId)
    const routed = meta ? pickedProviderOf(meta.provider, meta.model) : null
    if (!meta || !routed) return
    // The stop this switch is for: a Stop, a pause or a continue takes it off the books, a newer failure replaces it,
    // and his own message clears the failure it was made by.
    const stop = this.resumer.rowOf(sessionId)
    const next =
      routed === 'antigravity'
        ? Promise.resolve(this.agySwitchFor(meta))
        : this.limits.failover(sessionId, { provider: routed, model: meta.model ?? null, window, account: refused ?? meta.account ?? null })
    const switching = next
      .then((switched) => {
        if (this.closed || !switched || !stop || this.resumer.rowOf(sessionId) !== stop || !this.storedContinuableError(sessionId)) return
        // No gateway moves a Muse request: a pinned one opens its pin again, so the row stays on it and waits for its room.
        if (meta.provider === 'muse' && this.pinOf(this.store.getSession(sessionId) ?? meta)) return
        this.setAccount(sessionId, switched.to)
        // A live CLI keeps the scope it spawned under: its next turn boots on the new account.
        if (this.handles.has(sessionId)) this.pendingReboot.add(sessionId)
        this.limitReasons.set(sessionId, `a usage limit on ${switched.from}; the app switched to ${switched.to}`)
        this.releaseCapHold(sessionId)
      })
      .catch((err) => {
        console.warn(`[limits] failover for ${sessionId} failed:`, err)
      })
    this.limited.set(sessionId, { switching })
    if (!LIVE_STATUSES.has(meta.status) || meta.status === 'watching') this.continueAfterLimit(sessionId)
  }

  /**
   * Codex could not set an account up (failureKind.ts `account_setup`). The account leaves routing (accounts.ts
   * `markBroken`), so the thread's next pick and every new thread go elsewhere, and the threads on it re-pick at the
   * rebuild. The first time, one notice row on the thread names the account and the fix; later faults add none.
   */
  private accountSetupFault(meta: SessionMeta, account: string, words: string): void {
    const routed = limitProviderOf(meta)
    if (!routed || !this.limits?.markBroken?.(routed, account, words)) return
    console.log(`[accounts] ${routed}: ${account} failed Codex's account check ("${words}"); out of routing until it answers`)
    queueMicrotask(() => {
      if (this.closed) return
      this.append(meta.id, {
        type: 'notice',
        kind: 'limit',
        account,
        message: `${account} is out of routing: Codex could not set it up. ${accountSetupFix(words, account)}`
      })
    })
  }

  /** A Google account a thread moves to at its quota stop: none unless he turned the switch on, and never off a pin
   *  (docs/agents/antigravity.md "Holding and switching"). The cached picture alone picks it; no poll, no other host. */
  private agySwitchFor(meta: SessionMeta): Switched | null {
    const from = meta.account
    if (!from || !this.limitSettings().agySwitch) return null
    const to = this.limits?.routeFor(meta, this.pinOf(meta), { avoid: [from] }).route?.account ?? null
    return to && to !== from ? { from, to } : null
  }

  /** The limited session has settled: once the switch has landed (or found
   *  no account), the resumer looks, after a short delay so siblings on the
   *  same limit settle and the tree continues once. With no account left the
   *  stop waits there for room, or for Opus 5.6 where a Fable thread may fall back. */
  private continueAfterLimit(sessionId: string): void {
    const entry = this.limited.get(sessionId)
    if (!entry) return
    void entry.switching.then(() => {
      if (this.closed || this.limited.get(sessionId) !== entry) return
      this.limited.delete(sessionId)
      this.resumer.kick(LIMIT_CONTINUE_DELAY_MS)
    })
  }

  // ── threads resume by themselves (limitResume.ts) ───────────────────

  /** The computer's switches: each on until he turns it off. */
  limitSettings(): Required<LimitSettings> {
    const on = (key: string, fallback: boolean): boolean => {
      const raw = this.store.getSetting(key)
      return raw === null ? fallback : raw === '1'
    }
    return {
      resume: on(LIMIT_RESUME_SETTING, DEFAULT_LIMIT_SETTINGS.resume),
      fableFallback: on(FABLE_FALLBACK_SETTING, DEFAULT_LIMIT_SETTINGS.fableFallback),
      fableReturn: on(FABLE_RETURN_SETTING, DEFAULT_LIMIT_SETTINGS.fableReturn),
      agySwitch: on(AGY_SWITCH_SETTING, DEFAULT_LIMIT_SETTINGS.agySwitch)
    }
  }

  setLimitSettings(patch: Partial<LimitSettings>): LimitSettings {
    const before = this.limitSettings()
    if (patch.resume !== undefined) this.store.setSetting(LIMIT_RESUME_SETTING, patch.resume ? '1' : '0')
    if (patch.fableFallback !== undefined) this.store.setSetting(FABLE_FALLBACK_SETTING, patch.fableFallback ? '1' : '0')
    if (patch.fableReturn !== undefined) this.store.setSetting(FABLE_RETURN_SETTING, patch.fableReturn ? '1' : '0')
    if (patch.agySwitch !== undefined) this.store.setSetting(AGY_SWITCH_SETTING, patch.agySwitch ? '1' : '0')
    const after = this.limitSettings()
    // The stops on the books follow the switch: their stamps, and what a stop no longer owed had held back.
    if (after.resume !== before.resume || after.fableFallback !== before.fableFallback || after.agySwitch !== before.agySwitch) this.resumer.switched()
    return after
  }

  /** Whether the host will resume this stopped thread by itself: its settle wakes no parent and no master meanwhile. */
  resumesItself(sessionId: string): boolean {
    return this.resumer.owes(sessionId)
  }

  /**
   * The one line a thread stopped on a limit or an account Codex could not set up, and its parent, are told at the
   * stop when no account of its provider has room for its model now (shared/limitResume.ts `noRoomLine`): when room
   * returns, whether the app resumes it then, and that another model is the way on sooner. Null while another
   * account has room: the host moves the thread there by itself and nobody need act.
   */
  noRoomLine(sessionId: string): string | null {
    const meta = this.row(sessionId)
    const failure = this.folds.get(sessionId)?.failure
    if (!meta || !failure || failure.roomElsewhere !== false) return null
    if (failure.kind !== 'rate_limited' && failure.kind !== 'quota' && failure.kind !== 'account_setup') return null
    if (failure.kind === 'rate_limited' && stopWhyOf(failure) !== 'limit') return null
    const routed = limitProviderOf(meta)
    if (!routed) return null
    const model = meta.model ?? null
    // The thread's own account may have room again (a cooldown lifted): then nothing is out.
    if (this.limits?.hasRoom?.(routed, model, meta.account ?? null)) return null
    const name = (model && modelInfo(meta.provider, model.replace(/\[1m\]$/i, ''))?.label) || model || 'The model'
    const resetsAt = failure.limit?.resetsAt ?? this.limits?.opensAt?.(routed, model) ?? null
    return noRoomLine({ model: name, accounts: SIGN_IN_NAME[routed], resetsAt, now: Date.now(), zone: hisZone(this.store), resumes: this.resumer.owes(sessionId), tool: 'list_limits' })
  }

  /** `list_limits`: what each model has room for now and which accounts are out, as routing reads it; no poll. */
  limitsNow(): string {
    const read = this.limits?.limitsNow?.()
    if (!read) return 'this computer routes no accounts'
    const zone = hisZone(this.store)
    const now = Date.now()
    const at = (t: number | null): string | null => (t === null || t <= now ? null : clockWords(t, now, zone))
    return JSON.stringify({
      limited: read.models.filter((m) => !m.room).map((m) => ({ provider: m.provider, model: m.model, back: at(m.opensAt) })),
      available: read.models.filter((m) => m.room).map((m) => `${m.provider}:${m.model}`),
      accountsOut: read.out.map((o) => ({ provider: o.provider, account: o.account, why: o.why, until: at(o.until) }))
    })
  }

  /** The stop on the books for this thread, by a stable id (the thread and when it stopped); null with none. A newer
   *  stop has another id, so word of an older one can be known as superseded. */
  limitStopId(sessionId: string): string | null {
    const row = this.resumer.rowOf(sessionId)
    return row ? `${sessionId}:${row.stoppedAt}` : null
  }

  /** A thread the host had been going to resume, and now will not: whoever held its settle back reports it (a far owner). */
  onResumeEnded(listener: (sessionId: string) => void): () => void {
    this.resumeEnded.add(listener)
    return () => this.resumeEnded.delete(listener)
  }

  /** He pressed Continue on the thread: the night's count starts over for it and what is under it, and the stops his Continue
   *  covers (the thread and what it started) are his now, off the host's books, so a host resume in flight sends
   *  nothing after his. A failed sibling keeps its own. */
  tookOver(sessionId: string, by: { owner: boolean } = { owner: true }): void {
    // Only his own press starts the count over, for the thread he pressed and what is under it; any Continue takes the
    // stops it covers off the host's books.
    if (by.owner) this.resumer.heard(sessionId)
    this.resumer.halted(this.sessionTree(sessionId).map((session) => session.id))
  }

  /** The one admission of every host entry that sets a stopped or failed thread going again (the strip's Resume and
   *  Resume as Opus, Failed's Continue and Continue all, the failure card's Retry, a Resume of a stopped thread), singly
   *  or grouped: a thread whose tree he paused is refused before anything hears it, halts it, claims its stop or
   *  touches its count. His Resume of the tree is its way on. Answers the refusal's words, null to go. */
  restartRefusal(sessionId: string): string | null {
    return this.isTreePaused(sessionId) ? PAUSED_TREE_REFUSAL : null
  }
  private admitRestart(sessionId: string): void {
    const refused = this.restartRefusal(sessionId)
    if (refused) throw new Error(refused)
  }

  /** His Continue of one thread (Failed's Continue and Continue all, the failure card's Retry, a compact and retry):
   *  it takes the thread over from a host resume in flight, and only his own press starts the count over. */
  async continueByHim(sessionId: string, by: { owner: boolean }, run?: RunSettings, compact = false): Promise<void> {
    this.admitRestart(sessionId)
    this.tookOver(sessionId, by)
    await this.continueRun(sessionId, compact ? CONTINUE_AFTER_COMPACT : undefined, run, compact ? { compactFirst: true } : undefined)
  }

  /** Whether the thread is the limit resumer's to bring back: a stop on the books with its failure still showing.
   *  The boot resumer passes such a thread over. */
  limitOwned(sessionId: string): boolean {
    return !!this.resumer.rowOf(sessionId) && this.storedContinuableError(sessionId)
  }

  /**
   * A thread cut mid-turn by a restart whose model has no room on any account it may use: booting it would spend a
   * harness and one refused request to learn what the picture already says. It becomes the limit stop that request
   * would have made, the limit resumer's to bring back when the window does (resumeAfterBoot.ts); the nudge it then
   * gets says the host restarted too. False with room, or where the picture names no spent window (not built yet, a
   * cooldown alone): the boot resume goes on as ever. Claude and Codex threads only: no one can ask Muse its room.
   */
  bootLimitStop(sessionId: string, restartedAt?: number): boolean {
    const meta = this.store.getSession(sessionId)
    const routed = meta ? limitProviderOf(meta) : null
    if (!meta || (routed !== 'claude' && routed !== 'codex') || !this.limits?.spentWindow || !this.limits.hasRoom) return false
    const model = meta.model ?? null
    // The account a turn starting now takes: the best with room, else the one it has.
    const account = this.limits.routeFor(meta, this.pinOf(meta)).current ?? meta.account ?? null
    if (!account || this.limits.hasRoom(routed, model, account)) return false
    const window = this.limits.spentWindow(routed, model, account)
    if (!window || window === 'transient') return false
    this.setAccount(sessionId, account)
    this.append(sessionId, { type: 'error', message: BOOT_NO_ROOM_ROW, limit: { window } })
    this.append(sessionId, { type: 'status', status: 'error' })
    // The model reads this line: the instant as the boot nudge writes it.
    const when = restartedAt ? ` at ${new Date(restartedAt).toISOString()}` : ''
    this.limitReasons.set(sessionId, `the host restarting${when} while the model had no usage left, which has room again; the app resumed this thread by itself. A command that was running, in the foreground or the background, died with the restart`)
    return true
  }

  /** Start the resumer's clock (the server, once the accounts are known). Reports a restart carried over go in now
   *  for a thread at rest that nothing holds: never one whose last turn failed or was stopped, which waits as it did. */
  startLimitResumer(everyMs?: number): void {
    // Once per computer: the threads the fallback moved before falls were recorded may go back too (fableReturn.ts).
    // Off the launch path, once it has settled: its reads are the threads changed in the lookback alone.
    afterLaunch(() => {
      if (this.closed) return
      const at = Date.now()
      const seeded = seedFableFalls(this.store, at)
      if (seeded.length) console.log(`[limits] ${seeded.length} thread(s) the Fable fallback moved may go back (${Date.now() - at} ms)`)
    })
    this.resumer.start(everyMs)
    this.resumer.kick(0)
    this.limitStamps ??= setInterval(() => this.restampLimits(), everyMs ?? RESUME_TICK_MS)
    this.limitStamps.unref?.()
    // A thread the boot resumer is about to bring back is its to wake: the reports go in when that turn settles.
    const booting = new Set(this.store.listResumeAfterBoot().map((row) => row.sessionId))
    for (const id of [...this.pendingReports.keys()]) {
      if (booting.has(id) || this.storedContinuableError(id) || this.store.lastTurnStopped(id) || this.stopMarked(id)) continue
      this.resumerHost().released(id)
    }
  }

  /** Whether the thread's model has room now that the host can vouch for, on the account its next turn spends from;
   *  null when the host cannot say. One verdict for the host's own resume and the strip's two presses: a read from
   *  the provider after the stop and after any reset only the clock passed (`AccountsService.roomRead`, which asks
   *  for that read while the answer is unknown). A router without it (an older seam) reads the picture alone. */
  private roomNow(meta: SessionMeta, opts: { onRoute?: boolean } = {}): boolean | null {
    const routed = limitProviderOf(meta)
    if (!routed) return null
    const model = meta.model ?? null
    // A Google account: its own row's room is the whole answer, unless his switch lets an unpinned thread move to
    // another (docs/agents/antigravity.md "Holding and switching"). No gateway read vouches for agy's quota.
    if (routed === 'antigravity') {
      const own = agyRowOf(meta.account)
      if (this.limits?.hasRoom?.(routed, model, own) === true) return true
      return this.limitSettings().agySwitch && !this.pinOf(meta) && this.limits?.roomElsewhere?.(routed, model, own) === true
    }
    // `onRoute`: the route the nudge will take now, the row's account while it has room (as the gateway keeps it),
    // not a fresh pick: asked right before a host resume delivers.
    if (this.limits?.roomRead) {
      const failed = this.failedLimitOf(meta.id)
      // A fresh pick leaves out the accounts a try of this stop could not start on (`resumeAvoid`); the route a turn now takes is the route.
      const avoid = opts.onRoute ? undefined : this.resumeAvoid.get(meta.id)
      return this.limits.roomRead(meta, this.pinOf(meta), this.stopSince(meta.id), { ask: true, sticky: opts.onRoute === true, ...(failed ? { failed } : {}), ...(avoid?.length ? { avoid } : {}) })
    }
    const account = meta.account ?? null
    if (this.limits?.hasRoom?.(routed, model, account) === true) return true
    // Muse has no gateway to move a thread's request: its own account's room is the whole answer.
    return routed === 'muse' ? false : (this.limits?.roomElsewhere?.(routed, model, account) ?? null)
  }

  /** Other threads of this provider up on this account now (a live Muse session reports its account's usage). */
  private liveOn(provider: string, account: string | null, except: string): number {
    if (!account) return 0
    let n = 0
    for (const id of this.handles.keys()) {
      const s = id === except ? null : this.row(id)
      if (s && s.provider === provider && s.account === account && LIVE_STATUSES.has(s.status)) n++
    }
    return n
  }

  /** The limit that stopped the thread, as the room it needs reads it: its window, or credits for a quota stop. */
  private failedLimitOf(sessionId: string): { window?: LimitWindow; quota?: boolean } | undefined {
    const failure = this.folds.get(sessionId)?.failure
    return failure?.kind === 'quota' || failure?.limit?.window ? { window: failure.limit?.window, quota: failure.kind === 'quota' } : undefined
  }

  /** Put a resumed thread on the account the host vouched for (a lower pick read since the stop, when the best one was
   *  not); else the best pick for its model, as Route automatically makes it. A live harness on another account boots
   *  again for this turn. */
  private takeVouchedAccount(sessionId: string, model?: string): void {
    const row = this.row(sessionId)
    if (!row) return
    // On the model the nudge goes on: the Opus 5.6 its own harness boots on, before the row says so.
    const meta = model ? { ...row, model } : row
    const was = meta.account ?? null
    const failed = this.failedLimitOf(sessionId)
    const avoid = this.resumeAvoid.get(sessionId)
    const vouched = this.limits?.vouchedAccount?.(meta, this.pinOf(meta), this.stopSince(sessionId), { ...(failed ? { failed } : {}), ...(avoid?.length ? { avoid } : {}) }) ?? null
    // Held as the route while the resume runs and through the turn it starts, so the spawn takes it and the gateway
    // sends every request of that turn to it (`substitute`), until it is refused or the turn settles (`releaseHeldRoute`).
    this.limits?.holdRoute?.(sessionId, vouched)
    if (vouched) this.heldRoutes.add(sessionId)
    if (vouched) this.setAccount(sessionId, vouched.account)
    else this.expectAccount(sessionId, { fresh: true, ...(avoid?.length ? { avoid } : {}) })
    if (this.handles.has(sessionId) && (this.row(sessionId)?.account ?? null) !== was) this.pendingReboot.add(sessionId)
  }

  /** Per stopped thread, the accounts a host resume put it on whose nudge never went in: the next try takes another
   *  account with room (`takeVouchedAccount`, `roomNow`). Cleared by a nudge that goes in and by a new failure. */
  private readonly resumeAvoid = new Map<string, string[]>()

  /** Threads whose route a resume holds (`takeVouchedAccount`), until the turn it started settles. */
  private readonly heldRoutes = new Set<string>()
  private releaseHeldRoute(sessionId: string): void {
    this.heldRoutes.delete(sessionId)
    this.limits?.holdRoute?.(sessionId, null)
  }

  /** Room for the host's own resume: `roomNow`, and where a router cannot say (no vouched read at all), a switch of
   *  account that landed for this stop is room, by the forced poll that made it; a router that vouches reads that poll
   *  itself. The view and the last check before delivery both ask this. */
  private resumeRoom(meta: SessionMeta, opts: { onRoute?: boolean } = {}): boolean | null {
    return this.roomNow(meta, opts) ?? (!this.limits?.roomRead && this.limitReasons.has(meta.id) ? true : null)
  }

  /** The last check before a resume's or a press's delivery: the route the nudge will take still has room. When the
   *  resume took a hold, that is the held account itself on its service, never another the picture would choose now:
   *  if it no longer qualifies, the delivery stands down and the stop stays. */
  private routeStill(meta: SessionMeta): boolean {
    if (this.heldRoutes.has(meta.id) && this.limits?.holdOpen && this.limits.holdOpen(meta.id, meta.model ?? null) !== true) return false
    return this.resumeRoom(meta, { onRoute: true }) === true
  }

  /** When the thread's stop began, for `roomNow`: a read older than that vouches for nothing. A stop the resumer has
   *  no row for (none landed on this host) is judged from the thread's last change. */
  private stopSince(sessionId: string): number {
    return this.resumer.rowOf(sessionId)?.stoppedAt ?? this.store.getSession(sessionId)?.updatedAt ?? Infinity
  }

  /** The fall a thread goes back from at this turn start, or null: the switch on, the thread still on the Opus the
   *  fallback put it on and between turns, and Fable with room on an account it may use (its pin), by a read after the
   *  fall (shared/fableReturn.ts `decideReturn`). */
  private fableReturnOf(meta: SessionMeta): FableFall | null {
    const fall = meta.provider === 'claude' && isFallbackModel(meta.model) ? this.store.fableFall(meta.id) : null
    if (!fall || LIVE_STATUSES.has(meta.status) || !this.limitSettings().fableReturn) return null
    const fable = { ...meta, model: fall.model }
    const room = this.limits?.roomRead
      ? this.limits.roomRead(fable, this.pinOf(fable), fall.fellAt, { ask: true })
      : this.limits?.hasRoom?.('claude', fall.model, meta.account ?? null) === true || (this.limits?.roomElsewhere?.('claude', fall.model, meta.account ?? null) ?? null)
    return decideReturn({ fall, on: true, provider: meta.provider, model: meta.model, room }, this.limitClock()) ? fall : null
  }

  /** A Fable thread the fallback moves to `model` keeps the Fable it had, to go back to once Fable has room
   *  (fableReturn.ts): asked right before the row changes, while it still names the Fable. */
  private recordFall(sessionId: string, model: string): void {
    const was = this.store.getSession(sessionId)
    if (!was || model !== FABLE_FALLBACK_MODEL || !isFableModel(was.provider, was.model)) return
    const resetsAt = this.folds.get(sessionId)?.failure?.limit?.resetsAt ?? null
    this.store.putFableFall(sessionId, nextFall(this.store.fableFall(sessionId), was.model!, this.limitClock(), resetsAt))
  }

  /** A Fable stop of a thread that went back to Fable inside the night: its fall back to Opus 5.6 will be one after a
   *  return (`nextFall`'s `again`), no resume of the night (fableReturn.ts). */
  private fallsFree(sessionId: string, failure?: Failure): boolean {
    const meta = this.store.getSession(sessionId)
    const fall = meta && isFableModel(meta.provider, meta.model) ? this.store.fableFall(sessionId) : null
    if (fall?.returnedAt == null || this.limitClock() - fall.returnedAt >= RESUME_NIGHT_MS) return false
    // The failure the resumer is handed at the stop, before its row is written; the row's afterwards.
    const window = (failure ?? this.folds.get(sessionId)?.failure)?.limit?.window
    return typeof window === 'object' && window !== null && 'model' in window && /fable/i.test(window.model)
  }

  /** A Fable thread while Opus 5.6 has room the host can vouch for: it could go on as Opus now. */
  private canFallBack(meta: SessionMeta): boolean {
    if (!isFableModel(meta.provider, meta.model)) return false
    if (this.limits?.roomRead) return this.roomNow({ ...meta, model: FABLE_FALLBACK_MODEL }) === true
    return this.limits?.roomElsewhere?.('claude', FABLE_FALLBACK_MODEL, null) === true
  }

  /** A stop's limit as the limits strip reads it (src/shared/limitStrip.ts), by the host's picture now: when the
   *  model is back and how old that read is, whether it has room, and whether the thread could go on as Opus 5.6.
   *  The last known time stays once room is back; while the model is still out and the picture names no time, none is kept. */
  private limitNow(meta: SessionMeta, limit: NonNullable<Failure['limit']>): NonNullable<Failure['limit']> {
    const routed = limitProviderOf(meta)
    const model = meta.model ?? null
    const at = routed && !this.limits?.opensRead ? (this.limits?.opensAt?.(routed, model) ?? null) : null
    const opens = routed ? (this.limits?.opensRead?.(routed, model) ?? (at === null ? null : { at, asOf: null })) : null
    const room = this.roomNow(meta)
    // A provider whose accounts are not on the host's books keeps the time its own harness named.
    const kept = room === true || !routed ? { resetsAt: limit.resetsAt, asOf: limit.asOf ?? null } : { resetsAt: null, asOf: null }
    // Codex words every spent window alike, so a stop only its words named is filed as `5h`, or as a model with no
    // window (failureKind.ts `stopLimitOf`). The picture knows which window is full on its account: the stop takes it.
    const guessed = routed === 'codex' && (limit.window === '5h' || (typeof limit.window === 'object' && !limit.window.model.includes(':')))
    const window = (guessed ? this.limits?.spentWindow?.(routed, model, this.folds.get(meta.id)?.failure?.account ?? meta.account ?? null) : null) ?? limit.window
    return {
      ...(window !== undefined ? { window } : {}),
      ...(opens ? { resetsAt: opens.at, asOf: opens.asOf } : kept),
      room,
      ...(this.canFallBack(meta) ? { fallback: true } : {})
    }
  }

  /** Between account pushes the picture still moves by the clock: a cooldown lifts, and no push says so. Every
   *  stop the strip shows is read again (startLimitResumer's clock), and a thread whose limit moved is pushed. */
  restampLimits(): void {
    if (this.closed) return
    for (const [id, stale] of this.folds) {
      if (!stale.failure?.limit) continue
      const meta = this.store.getSession(id)
      if (!meta || meta.archived) continue
      // "Owed" is the resumer's word of now, both ways: a stop it no longer owes (its switch is off and Fable has room
      // again, so the fallback that owed it is moot) must not read as on its way, which would hide the strip's press;
      // one it has come to owe (Opus 5.6 has room now for a Fable stop with the resume switch off) reads as on its way.
      const owes = this.resumer.owes(id)
      if (stale.failure.resume?.state === 'owed' && !owes) this.markResume(id, null)
      else if (owes && stale.failure.resume?.state !== 'owed') this.markResume(id, this.resumer.owed(id))
      const fold = this.folds.get(id) ?? stale
      const failure = fold.failure
      if (!failure?.limit) continue
      const limit = this.limitNow(meta, failure.limit)
      if (!sameLimit(limit, failure.limit)) {
        this.putFold({ ...fold, failure: { ...failure, limit } })
        this.notifyMeta(this.store.getSession(id) ?? meta, 'accounts')
      }
      // The stamp says when the host gives the stop up, which follows the reset just read (`staleAt`): written when it moved.
      if (owes) this.markResume(id, this.resumer.owed(id))
    }
  }

  /** Stamp the fold's failure with what the host owes the thread. */
  private markResume(sessionId: string, resume: NonNullable<Failure['resume']> | null): boolean {
    const fold = this.folds.get(sessionId)
    if (!fold?.failure) return false
    const { resume: prior, ...rest } = fold.failure
    if (JSON.stringify(prior ?? null) === JSON.stringify(resume)) return false
    this.putFold({ ...fold, failure: resume ? { ...rest, resume } : rest })
    const meta = this.row(sessionId)
    if (meta) this.notifyMeta(meta)
    return true
  }

  private resumerHost(): ResumerHost {
    return {
      enabled: () => !this.closed && this.limitSettings().resume,
      rootOf: (id) => this.rootSessionOf(id),
      treeOf: (id) => this.sessionTree(id).map((session) => session.id),
      lineOf: (id) => {
        const line: string[] = []
        for (let at: string | null | undefined = id; at && line.length < 64 && !line.includes(at); at = this.store.getSession(at)?.parentId) line.push(at)
        return line
      },
      summaryOf: (id) => this.folds.get(id)?.failure?.summary ?? null,
      reasonOf: (id) => this.limitReasons.get(id) ?? null,
      view: (id) => {
        const meta = this.store.getSession(id)
        if (!meta) return null
        const routed = pickedProviderOf(meta.provider, meta.model)
        const model = meta.model ?? null
        const account = meta.account ?? null
        return {
          failed: this.storedContinuableError(id),
          // Settled on the failure, nothing queued or booting; a switch of account in flight lands first.
          // A harness that died under a stop (`stopped` by the liveness sweep) is at rest too: the continue boots a fresh one.
          atRest:
            (meta.status === 'idle' || meta.status === 'error' || meta.status === 'watching' || meta.status === 'stopped') &&
            this.canContinueError(meta) &&
            // Its job's home cannot be asked yet: a try now would only be spent.
            !this.jobWait(id) &&
            !this.starting.has(id) &&
            !this.limited.has(id) &&
            // The boot resumer has not passed it over yet.
            !this.resumePending.has(id) &&
            // Frozen for a move to another host: its stop goes with it.
            !this.store.movingTo(id) &&
            // A release in flight goes first; words merely waiting in the queue go after the recovery settles.
            !this.draining.has(id) &&
            !this.handing.has(id),
          archived: meta.archived === true,
          paused: this.isTreePaused(id),
          room: this.resumeRoom(meta),
          fallback: this.limitSettings().fableFallback && this.canFallBack(meta),
          liftsAt: routed ? (this.limits?.capLiftsAt?.(routed, model, this.folds.get(id)?.failure?.account ?? account) ?? null) : null,
          // The reset the stop's own row shows: a limit that knows it waits to it, however far (shared/limitResume.ts `staleAt`).
          resetsAt: this.folds.get(id)?.failure?.limit?.resetsAt ?? null,
          // A Muse stop nothing can ever read the room of: no poll reaches Muse, and no session of its own on the account.
          blind: this.limits?.roomUnknowable?.(meta, this.pinOf(meta), (on) => this.liveOn(meta.provider, on, id), this.failedLimitOf(id)) ?? false
        }
      },
      mark: (id, resume) => this.markResume(id, resume),
      free: (id, failure) => this.fallsFree(id, failure),
      resume: (rootId, ids, reason, made, fallback, claimed) => this.resumeStops(rootId, ids, reason, made, fallback, claimed),
      gaveUp: (id, why, made, sent) => {
        if (this.closed) return
        // A night spent on an Opus 5.6 harness that would not start says why, once.
        const refused = this.bootRefusals.get(id)
        this.bootRefusals.delete(id)
        // When room returns, where the host knows: "waiting for you" is said only when nothing has room, and then says when it will.
        const back = why === 'blind' ? '' : roomReturnsWords(this.folds.get(id)?.failure?.limit?.resetsAt ?? null, Date.now(), hisZone(this.store))
        this.append(id, { type: 'notice', kind: 'limit', message: gaveUpWords(why, made, sent) + back + (refused ? `. The last try could not start Opus 5.6: ${refused}.` : '') })
      },
      report: (id) => {
        const meta = this.row(id)
        if (this.closed || !meta) return
        notifyParentOfSettle(this, meta)
        for (const listener of this.resumeEnded) listener(id)
      },
      ended: (id) => {
        if (this.closed) return
        for (const listener of this.resumeEnded) listener(id)
      },
      released: (id) => {
        const meta = this.store.getSession(id)
        if (!meta || meta.archived || this.capHolds.has(id)) return
        if ((meta.status === 'idle' || meta.status === 'watching') && !this.isTreePaused(id)) this.drainSettled(id)
      }
    }
  }

  /** The host's own resume of a tree's stops (limitResume.ts `resumeTree`), held to the strip's press's standard
   *  (`continueStops`). The threads are judged and claimed in one step, the claim being the continue queue itself
   *  (`holdingNudge`): no other continue of a thread runs between the judgement and the nudge, and a thread another
   *  continue already holds is left to it. A thread goes on only while its claim stands (`claimed`: the very stop, not
   *  his since), its failure still shows and its switch is on; a fallback thread goes on as Opus 5.6 only while it is
   *  still on the model it had, Fable still has no room the host can vouch for and Opus 5.6 has. Its nudge's own
   *  harness boots on Opus 5.6, and the row says Opus 5.6 only once the nudge is in: a nudge that never goes in leaves
   *  the row as it was, so there is nothing to undo. Each thread's row ("Resumed …, 1 of 3 in 12 hours") is written once
   *  its harness accepted the nudge. Answers the threads nudged. */
  private async resumeStops(
    rootId: string,
    ids: readonly string[],
    reason: (sessionId: string) => string,
    made: (sessionId: string) => number,
    fallback: readonly string[],
    claimed: (sessionId: string) => boolean
  ): Promise<string[]> {
    const allowed = (id: string): boolean => (fallback.includes(id) ? this.limitSettings().fableFallback : this.limitSettings().resume)
    // His Stop's mark too: the host resumes nothing he stopped, across a restart as well (R4 walk).
    const still = (id: string): boolean => !this.closed && claimed(id) && this.storedContinuableError(id) && allowed(id) && !this.store.movingTo(id) && !this.stopMarked(id)
    // Each of these was just charged a try: an older try's boot refusal is no longer the last one's (R21-S3).
    for (const id of ids) this.bootRefusals.delete(id)
    const picked = ids.filter((id) => still(id) && !this.nudging.has(id))
    if (picked.length === 0) return []
    return this.holdingNudge(picked, async () => {
      const before = new Map(
        picked.map((id) => [id, { model: this.row(id)?.model ?? null, why: stopWhyOf(this.folds.get(id)?.failure) ?? 'limit', failure: this.folds.get(id)?.failure ?? null }])
      )
      /** The threads going on as Opus 5.6: their nudge's own harness boots on it, and the row says so once it is in. */
      const moving = new Set<string>()
      /** Still the claimed stop, on the model it had, with room the host can vouch for on the route the nudge will take:
       *  asked before the boot and again by the driver right before delivery, as the press asks. A thread going on as
       *  Opus 5.6 needs Opus 5.6's room on its held route and Fable still out; a cut turn goes on its clock alone. */
      const open = (id: string): boolean => {
        const meta = this.row(id)
        const was = before.get(id)
        if (!still(id) || !meta || !was || meta.archived || meta.model !== was.model) return false
        // On the route the nudge will take (the held account), as for an ordinary resume: an Opus route that filled while
        // its harness booted is not traded for another Opus account nobody holds.
        if (moving.has(id)) return this.routeStill({ ...meta, model: FABLE_FALLBACK_MODEL }) && this.roomNow(meta) !== true
        return was.why !== 'limit' || this.routeStill(meta)
      }
      const going: string[] = []
      for (const id of picked) {
        // Fable is out everywhere: the thread goes on as Opus 5.6 at the effort and context it had, and stays there.
        if (fallback.includes(id)) {
          const meta = this.row(id)
          if (!meta || meta.model !== before.get(id)?.model || this.roomNow(meta) === true || !this.canFallBack(meta)) continue
          moving.add(id)
        }
        this.takeVouchedAccount(id, moving.has(id) ? FABLE_FALLBACK_MODEL : undefined)
        going.push(id)
      }
      const sent = new Set(
        going.length === 0
          ? []
          : await this.continueRun(rootId, reason, undefined, {
              only: new Set(going),
              holding: new Set(going),
              still: open,
              model: (id) => (moving.has(id) ? FABLE_FALLBACK_MODEL : null),
              sent: (id) => this.resumer.wentIn(rootId, id)
            }).catch(
              (error: unknown) => (error as { nudged?: string[] }).nudged ?? []
            )
      )
      for (const id of going) {
        // A nudge that went in keeps its hold until its turn settles: the gateway may ask for the thread's account at any
        // request of that turn (`releaseHeldRoute`). One that never went in left the row as it was.
        if (!sent.has(id)) {
          this.releaseHeldRoute(id)
          // The account it was put on did not take it: the next try goes elsewhere. A cut turn waits on its clock alone.
          const on = this.row(id)?.account
          if (on && before.get(id)?.why !== 'cut') this.resumeAvoid.set(id, [...new Set([...(this.resumeAvoid.get(id) ?? []), on])])
          continue
        }
        this.resumeAvoid.delete(id)
        // A fall after a return to Fable is no resume of the night: its charge is taken back, so a return never leaves a
        // thread waiting where it would have gone on (fableReturn.ts).
        const fall = moving.has(id) ? this.store.fableFall(id) : null
        if (fall?.again) this.store.forgiveLimitResume(rootId, id)
        const words = resumedWords(moving.has(id) ? 'fallback' : (before.get(id)?.why ?? 'limit'), made(id))
        this.append(id, { type: 'notice', kind: 'limit', message: fall ? fallWords(words, fall) : words })
        this.limitReasons.delete(id)
      }
      return [...sent]
    })
  }

  /** A row his Pause paused only for its tree (its pause record says no turn was cut): back on his Resume as the Pause
   *  found it, with nothing sent (`resumeTree`). A master its batch keeps watching is watching again, with its row in the
   *  mid-turn ledger as before the Pause. */
  private settleUnsentPause(sessionId: string, was: SessionStatus | null): void {
    const status: SessionStatus = was === 'watching' || was === 'error' || was === 'stopped' || was === 'done' || was === 'queued' ? was : 'idle'
    this.appendStatus(sessionId, status)
    const next = this.store.updateSession(sessionId, { status, busySince: null, pausedAt: null, frozenActiveElapsed: null })
    this.store.putPauseRecord(sessionId, null)
    // A kickoff his Pause stood down goes back to the scheduler: only `startQueued` sends it.
    if (status === 'queued') this.scheduler.noteQueued(sessionId)
    if (status === 'watching') {
      this.watchingSince.set(sessionId, Date.now())
      if (this.masterKeepsWatching(sessionId)) this.recordMidTurn(sessionId, Date.now())
    }
    if (next) this.notifyMeta(next)
  }

  /** At his Resume: the completed-turn pass, else the notes reminder, a row at rest still owes (one his Pause stood
   *  down), runs as the settle would have run it. A row with words to send, or at work, keeps it for its next settle. */
  private releaseOwedPasses(rootId: string): void {
    if (this.closed || this.isTreePaused(rootId)) return
    for (const { id } of this.sessionTree(rootId)) this.owedAtRest(id)
  }

  /** A row at rest with nothing queued runs the pass, else the notes reminder, it still owes. A row whose queued message
   *  a release is sending (`handing`, `draining`) keeps it for that turn's settle, never beside it (R3-O3); a release
   *  that ended at rest with no turn (a command that opens none) looks here again (R4-S5); his Stop keeps it for a turn
   *  he permits. */
  private owedAtRest(id: string): void {
    if (this.closed || this.isTreePaused(id) || this.stopMarked(id)) return
    if (this.row(id)?.status !== 'idle' || (this.queues.get(id)?.length ?? 0) > 0 || this.passActive.has(id) || this.handing.has(id) || this.draining.has(id)) return
    const pass = this.passPending.get(id)
    if (pass) {
      this.passPending.delete(id)
      void this.runTurnPass(id, pass)
    } else if (this.notesDue.has(id) && !this.notesReminderSent.has(id) && !this.notedRecently(id)) {
      this.notesDue.delete(id)
      this.notesReminderSent.add(id)
      void this.runNotesReminder(id)
    }
  }

  /** The one release of what a tree's pause held, at his Resume and at his Stop: each row of the tree at rest (idle,
   *  watching, error or stopped) lets its queue go the usual way once the tree is unpaused. A row the scheduler holds
   *  (`queued`: the running cap, `after`) is never one of them, and a row at work lets go at its own settle. */
  private releaseHeld(rootId: string): void {
    if (this.closed || this.isTreePaused(rootId)) return
    for (const { id } of this.sessionTree(rootId)) {
      const status = this.row(id)?.status
      if (status !== 'idle' && status !== 'watching' && status !== 'error' && status !== 'stopped') continue
      if (this.queues.get(id)?.length) this.drainQueue(id)
    }
  }

  /** When the session last produced or received anything (drives
   *  idleForSeconds in the orchestrator's supervision tools). */
  lastActivityAt(sessionId: string): number {
    return this.lastActivity.get(sessionId) ?? this.store.getSession(sessionId)?.updatedAt ?? 0
  }

  // ── workspaces & projects ──────────────────────────────────────────

  /** Creates in flight, by normalized path: the git reads between the existing-path
   *  check and the insert let a second create for the folder pass the check. */
  private readonly creatingWorkspaces = new Map<string, Promise<WorkspaceMeta>>()

  /** One workspace per real folder, including symlinks and trailing slashes. */
  createWorkspace(path: string, name?: string, opts: { linkId?: string; kind?: 'work'; sector?: string | null; home?: string } = {}): Promise<WorkspaceMeta> {
    const key = workspacePathKey(path)
    const inFlight = this.creatingWorkspaces.get(key)
    if (inFlight) return inFlight
    const run = this.createWorkspaceNow(path, key, name, opts).finally(() => this.creatingWorkspaces.delete(key))
    this.creatingWorkspaces.set(key, run)
    return run
  }

  private async createWorkspaceNow(path: string, key: string, name: string | undefined, opts: { linkId?: string; kind?: 'work'; sector?: string | null; home?: string }): Promise<WorkspaceMeta> {
    const existing = this.store.listWorkspaces().find((w) => workspacePathKey(w.path) === key)
    // A folder is one workspace: a Work create never turns a code workspace's folder into a job.
    if (existing && opts.kind === 'work' && workspaceKindOf(existing) !== 'work') throw new Error(`${existing.name} is a repo's workspace at that folder`)
    if (existing) return existing
    // The Work switch decides whether a Work thing can be made (work/scope.ts); the row decides everything after.
    if (opts.kind === 'work' && !workEnabled(this.store)) throw new WorkRefused(WORK_OFF)
    // A workspace names a folder on this host. A client that has not yet
    // heard which host owns a folder (another host's catalog still loading)
    // falls back to this one; a folder that is not here is not ours.
    if (!isDirectory(path)) throw new Error(`no such folder on this host: ${path}`)
    // Keep the caller's folder spelling for cwd consumers, without a trailing slash.
    path = stripWorkspaceTrailingSlashes(path)
    // A Work workspace is the app's own folder, never a checkout.
    const git = opts.kind === 'work' ? false : await isGitRepo(path)
    const meta: WorkspaceMeta = {
      id: nanoid(12),
      name: name ?? basename(path),
      path,
      git,
      githubRepo: git ? await githubRepoOf(path) : null,
      githubRepoCheckedAt: git ? Date.now() : null,
      ...(opts.linkId ? { linkId: opts.linkId } : {}),
      ...(opts.kind === 'work' ? { kind: 'work' as const, ...(opts.sector ? { sector: opts.sector } : {}), ...(opts.home ? { home: opts.home } : {}) } : {}),
      createdAt: Date.now()
    }
    // A thread outside every workspace stays there: a workspace made later at
    // its folder never claims it.
    this.store.insertWorkspace(meta)
    this.notifyCatalog('workspaces')
    return meta
  }

  /** Boot migration: publish each changed catalog once, after all folds. */
  foldWorkspaces(): void {
    const folded = foldWorkspaces(this.store)
    if (folded.removed) this.notifyCatalog('workspaces')
    if (folded.projectsMoved) this.notifyCatalog('projects')
  }

  listWorkspaces(): WorkspaceMeta[] {
    return this.store.listWorkspaces()
  }

  /**
   * `workspace.list`'s answer: each checkout's GitHub repo as its git config says now (an origin added after the
   * workspace was opened, a remote moved), read again at most every `REPOS_FRESH_MS` and only where that config
   * changed. The inbox refresh alone used to read them, and a host that runs no inbox (the box) kept the repo it saw at
   * create: null for a checkout whose origin came later, so Clone all had nothing to clone it from.
   */
  async listWorkspacesFresh(now = Date.now(), waitMs = REPOS_WAIT_MS): Promise<WorkspaceMeta[]> {
    if (now - this.reposReadAt >= REPOS_FRESH_MS) {
      this.reposReadAt = now
      this.reposReading ??= this.refreshWorkspaceRepos()
        // A read that failed is asked again by the next ask, not in 30 s.
        .catch(() => void (this.reposReadAt = -Infinity))
        .finally(() => (this.reposReading = null))
    }
    // The ask waits for the read a short while only: it is the window's probe of the link (supervisor.ts
    // PROBE_METHOD), and on a host whose loop or disk is held the file reads took seconds (2026-12-21: 20 s, past
    // the probe's 8 s, so the window dropped a live link). Past the wait it answers the rows it has; the read goes
    // on, and a repo that changed reaches every window and peer as the catalog's push.
    if (this.reposReading) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([this.reposReading, new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))])
      clearTimeout(timer)
    }
    return this.store.listWorkspaces()
  }
  private reposReadAt = -Infinity
  private reposReading: Promise<unknown> | null = null

  /** Re-reads the GitHub repo of every git workspace whose git config changed
   *  since it was last read (or was never read). Reads files only, never
   *  spawns, and pushes the catalog only when a slug changed. The inbox
   *  refresh and `workspace.list` (`listWorkspacesFresh`) call this. */
  async refreshWorkspaceRepos(): Promise<WorkspaceMeta[]> {
    let changed = false
    const git = this.store.listWorkspaces().filter((ws) => ws.git)
    // Every config's time at once: one after another, each read waited a turn of a busy loop.
    const mtimes = await Promise.all(git.map((ws) => ((ws.githubRepoCheckedAt ?? null) === null ? null : gitConfigMtime(ws.path))))
    for (const [i, ws] of git.entries()) {
      const checkedAt = ws.githubRepoCheckedAt ?? null
      const mtime = mtimes[i] ?? null
      if (checkedAt !== null && mtime !== null && mtime <= checkedAt) continue
      const repo = await githubRepoOf(ws.path)
      this.store.setWorkspaceGithubRepo(ws.id, repo, Date.now())
      if (repo !== (ws.githubRepo ?? null)) changed = true
    }
    if (changed) this.notifyCatalog('workspaces')
    return this.store.listWorkspaces()
  }

  jobFolded(workspaceId: string): void {
    // A warm provider may still advertise the independent copy's tools.
    // Pick up the home at the next turn boundary, keeping the same thread.
    for (const id of new Set([...this.handles.keys(), ...this.starting.keys()])) {
      const thread = this.store.getSession(id)
      if (thread && this.workspaceIdOf(thread) === workspaceId) this.pendingReboot.add(id)
    }
    this.notifyCatalog('workspaces')
  }

  /** Removing a stand-in leaves its thread history behind the Work fence.
   * A missing workspace is an orphan, never a Work Chat or another job. */
  retireStandIn(workspaceId: string): void {
    if (!this.store.listWorkspaces().some(w => w.id === workspaceId && w.kind === 'work' && w.home)) throw new Error('This job is not a stand-in.')
    this.store.deleteWorkspace(workspaceId)
    for (const listener of this.workspaceDeleteListeners) listener(workspaceId)
    this.notifyCatalog('workspaces')
    this.notifyCatalog('projects')
  }

  /** Removes the workspace, its projects, and their threads (worktrees stay on disk). */
  async deleteWorkspace(workspaceId: string): Promise<void> {
    if (this.store.listWorkspaces().some(w => w.id === workspaceId && w.home))
      throw new Error('Remove this job’s stand-in from its own window.')
    const gone = this.workspaceGoing?.(workspaceId)
    for (const s of this.store.sessionsOfWorkspace(workspaceId)) {
      if (!s.parentId) await this.delete(s.id) // one-off chats; roots cascade
    }
    const projectIds = this.store.deleteWorkspace(workspaceId)
    for (const pid of projectIds) await this.deleteProjectSessions(pid)
    gone?.()
    for (const listener of this.workspaceDeleteListeners) listener(workspaceId)
    this.notifyCatalog('workspaces')
    this.notifyCatalog('projects')
  }

  async createProject(
    workspaceId: string,
    name: string,
    mode: ProjectMode,
    opts: { branch?: string; baseRef?: string; linkId?: string; lifeosProjectId?: string } = {}
  ): Promise<ProjectMeta> {
    const ws = this.store.listWorkspaces().find((w) => w.id === workspaceId)
    if (!ws) throw new Error(`unknown workspace: ${workspaceId}`)
    let cwd = ws.path
    let branch: string | null = null
    if (mode === 'worktree') {
      if (!ws.git) throw new Error('worktree projects need a git workspace')
      const wt = await addProjectWorktree(ws.path, name, opts)
      void sharePackages(ws.path, wt.cwd)
      cwd = wt.cwd
      branch = wt.branch
    } else if (ws.kind !== 'work') {
      // A Work workspace's folder is never a checkout: no branch to ask git for.
      branch = await currentBranch(ws.path)
    }
    const meta: ProjectMeta = {
      id: nanoid(12),
      workspaceId,
      name,
      mode,
      branch,
      cwd,
      archived: false,
      ...(opts.linkId ? { linkId: opts.linkId } : {}),
      // A Work workspace's project mirrors one of LifeOS's (work.project.open).
      ...(opts.lifeosProjectId ? { lifeosProjectId: opts.lifeosProjectId } : {}),
      createdAt: Date.now()
    }
    this.store.insertProject(meta)
    void ensureLocalExclude(cwd) // plan docs (.temp-code/) stay out of git
    seedJournal(meta) // PROJECT.md — the shared journal threads append to
    this.notifyCatalog('projects')
    return meta
  }

  /** Finish the LifeOS half of a newly created code project after a retry. */
  fileCodeProject(id: string, lifeosProjectId: string): void {
    const row = this.store.getProject(id)
    if (!row || row.lifeosProjectId === lifeosProjectId) return
    if (row.lifeosProjectId) throw new Error('This project already belongs to another LifeOS project.')
    this.store.setProjectLifeosId(id, lifeosProjectId)
    this.notifyCatalog('projects')
  }

  listProjects(): ProjectMeta[] {
    return this.store.listProjects()
  }

  /** A workspace's LifeOS sector (work.lifeos.link), told to every client in the `workspaces` push. */
  setWorkspaceSector(workspaceId: string, sector: string | null): void {
    this.store.setWorkspaceSector(workspaceId, sector)
    this.notifyCatalog('workspaces')
  }

  /** The workspace's name alone, trimmed: its folder is not moved and its path never changes. */
  renameWorkspace(workspaceId: string, name: string): void {
    const t = name.trim()
    if (!t) throw new Error('refused: a workspace needs a name')
    if (t.length > WORKSPACE_NAME_MAX) throw new Error(`refused: a workspace name is at most ${WORKSPACE_NAME_MAX} characters`)
    const ws = this.store.listWorkspaces().find((w) => w.id === workspaceId)
    if (!ws) throw new Error(`unknown workspace: ${workspaceId}`)
    if (ws.name === t) return
    this.store.renameWorkspace(workspaceId, t)
    this.notifyCatalog('workspaces')
  }

  getProject(projectId: string): ProjectMeta | null {
    return this.store.getProject(projectId)
  }

  renameProject(projectId: string, name: string): void {
    const t = name.trim()
    if (!t) return
    this.store.renameProject(projectId, t)
    this.touchProjectSettings(projectId)
  }

  setProjectAccounts(projectId: string, pins: AccountPins): void {
    if (!this.store.getProject(projectId)) throw new Error(`unknown project: ${projectId}`)
    this.store.setProjectAccounts(projectId, pins)
    this.touchProjectSettings(projectId)
    this.expectAccountsUnder((s) => s.projectId === projectId)
  }

  /** A project's preamble: edits reach new threads only (a running thread
   *  keeps the text it opened with, on its first user-text row). */
  setProjectPreamble(projectId: string, preamble: string | null, enabled: boolean): void {
    if (!this.store.getProject(projectId)) throw new Error(`unknown project: ${projectId}`)
    this.store.setProjectPreamble(projectId, normalizePreamble(preamble), enabled)
    this.touchProjectSettings(projectId)
  }

  /** Where a linked project's new threads start; null follows Thread defaults. */
  setProjectStartOn(projectId: string, startOn: StartOn | null): void {
    if (!this.store.getProject(projectId)) throw new Error(`unknown project: ${projectId}`)
    this.store.setProjectStartOn(projectId, startOn)
    this.touchProjectSettings(projectId)
  }

  /** A setting of the project changed here: stamp `settings_updated_at` and
   *  push the catalog, so a follower on another host (the Mac, for a project
   *  whose home is the box) hears it (shared/projectLinks.ts). */
  private touchProjectSettings(projectId: string, at: number = Date.now()): void {
    this.store.touchProjectSettings(projectId, at)
    this.notifyCatalog('projects')
  }

  /** One project across hosts (shared/projectLinks.ts): the linker on the
   *  peer holder stamping this host's rows with the ids their copies share.
   *  A row that already carries the id is untouched; an unknown id is skipped. */
  /** Clears the link id of every Work workspace that carries one (shared/projectLinks.ts): the linker runs it before it pairs. The count cleared. */
  unlinkWorkWorkspaces(): number {
    const linked = this.store.listWorkspaces().filter((w) => !pairable(w) && w.linkId)
    for (const w of linked) this.store.setWorkspaceLink(w.id, null)
    if (linked.length) this.notifyCatalog('workspaces')
    return linked.length
  }

  linkCatalog(args: CatalogLinkArgs): void {
    const workspaces = this.store.listWorkspaces()
    const projects = this.store.listProjects()
    let ws = false
    let pr = false
    for (const { id, linkId } of args.workspaces) {
      const row = workspaces.find((w) => w.id === id)
      // A Work workspace is never linked, whoever asks (shared/projectLinks.ts, architecture §19).
      if (!row || row.linkId === linkId || !pairable(row)) continue
      this.store.setWorkspaceLink(id, linkId)
      ws = true
    }
    for (const { id, linkId } of args.projects) {
      const row = projects.find((p) => p.id === id)
      if (!row || row.linkId === linkId) continue
      this.store.setProjectLink(id, linkId)
      pr = true
    }
    for (const { id, note } of args.notes ?? []) {
      const row = projects.find((p) => p.id === id)
      if (!row || (row.linkNote ?? null) === note) continue
      this.store.setProjectLinkNote(id, note)
      pr = true
    }
    if (ws) this.notifyCatalog('workspaces')
    if (pr) this.notifyCatalog('projects')
  }

  /** A project's link facts for a start on another host (crossHostAgents.ts):
   *  the far host finds or creates its copy by them (projectLinks.ts). A
   *  project or workspace with no link id yet gets one minted and stamped
   *  here, and the catalog pushed, so the far copy carries a durable id. */
  projectLinkFacts(projectId: string): ProjectLinkFacts | null {
    const p = this.store.getProject(projectId)
    const ws = p ? this.store.listWorkspaces().find((w) => w.id === p.workspaceId) : null
    if (!p || !ws) return null
    const workspaceLinkId = ws.linkId || newWorkspaceLinkId()
    const linkId = p.linkId || newProjectLinkId()
    if (!ws.linkId) {
      this.store.setWorkspaceLink(ws.id, workspaceLinkId)
      this.notifyCatalog('workspaces')
    }
    if (!p.linkId) {
      this.store.setProjectLink(p.id, linkId)
      this.notifyCatalog('projects')
    }
    const jobs = jobRowsOfRepo(this.scopeFacts(), ws)
    // Of several jobs, the first another computer may have to ask for: it only words a job that could not be asked.
    const jobHome = jobs.find((row) => !ONE_KIND_WITHHELD.includes(row.workSector ?? ''))?.workHost ?? null
    return {
      linkId,
      workspaceLinkId,
      name: p.name,
      branch: p.branch,
      mode: p.mode,
      workspacePath: ws.path,
      cwd: p.cwd,
      ...(ws.githubRepo ? { workspaceGithubRepo: ws.githubRepo } : {}),
      ...(jobHome ? { jobHome } : {})
    }
  }

  /** The project at the folder of the repo a thread was started in, for a thread in no project: what a start or a helper
   *  on another computer sends, so that computer finds its copy of the repo. */
  repoProjectOf(session: SessionMeta): string | null {
    if (session.projectId || fencedSession(session) || !session.workspaceId) return null
    const repo = this.store.listWorkspaces().find((w) => w.id === session.workspaceId && workspaceKindOf(w) !== 'work')
    return (repo && this.store.listProjects().find((p) => p.workspaceId === repo.id && !p.archived && p.cwd === repo.path)?.id) ?? null
  }

  /** Everything the project's settings home holds for it, as one bundle. */
  getProjectSettings(projectId: string): ProjectSettingsBundle {
    const p = this.store.getProject(projectId)
    if (!p) throw new Error(`unknown project: ${projectId}`)
    return {
      name: p.name,
      archived: p.archived,
      preamble: p.preamble ?? null,
      preambleEnabled: p.preambleEnabled !== false,
      accountPins: p.accountPins ?? {},
      review: this.getReviewSettings(projectId),
      plans: this.getPlanSettings(projectId),
      build: this.getProjectBuild(projectId),
      turnPass: this.getProjectTurnPass(projectId),
      startOn: p.startOn ?? null,
      updatedAt: p.settingsUpdatedAt ?? null
    }
  }

  /** Writes the bundle whole. The home stamps now; a follower passes the
   *  home's stamp (`at`) so the copies agree on when it changed. */
  setProjectSettings(projectId: string, bundle: ProjectSettingsBundle, at: number = Date.now()): void {
    const p = this.store.getProject(projectId)
    if (!p) throw new Error(`unknown project: ${projectId}`)
    const name = bundle.name.trim()
    if (name && name !== p.name) this.store.renameProject(projectId, name)
    if (bundle.archived !== p.archived) this.store.setProjectArchived(projectId, bundle.archived)
    this.store.setProjectPreamble(projectId, normalizePreamble(bundle.preamble), bundle.preambleEnabled)
    this.store.setProjectAccounts(projectId, bundle.accountPins)
    this.store.setSetting(`review:project:${projectId}`, bundle.review ? JSON.stringify(bundle.review) : null)
    setPlanSettings(this.store, projectId, bundle.plans)
    this.store.setSetting(`build:project:${projectId}`, bundle.build ? JSON.stringify(bundle.build) : null)
    this.store.setSetting(`turn-pass:project:${projectId}`, bundle.turnPass ? JSON.stringify(bundle.turnPass) : null)
    if (bundle.startOn !== undefined) this.store.setProjectStartOn(projectId, bundle.startOn)
    this.touchProjectSettings(projectId, at)
    this.expectAccountsUnder((s) => s.projectId === projectId)
  }

  /** Pin a root thread as a master (CLAUDE.md "Master threads"), or unpin
   *  it. Several per project may be; a subagent never. Clients hear it as
   *  the thread's meta; its harness reads the pin at its next spawn. This
   *  is the person's act (a chat pinning itself is selfPin), and his unpin
   *  is remembered, so that chat does not pin itself again. */
  setMaster(sessionId: string, master: boolean): void {
    const thread = this.store.getSession(sessionId)
    if (!thread) throw new Error(`unknown session: ${sessionId}`)
    if (this.store.sisterOf(sessionId)) throw new Error(SISTER_REFUSED)
    if (thread.parentId) throw new Error(`session ${sessionId} is a subagent; only a root thread can be a master`)
    if (!!thread.isMaster === master) return
    // Read before the mark moves: what this thread's harness listed at its spawn.
    const listed = this.mayPinItself(thread)
    const next = this.store.updateSession(sessionId, { isMaster: master })
    this.store.setSetting(masterDeclinedKey(sessionId), master ? null : '1')
    if (next) this.notifyMeta(next)
    this.heardPin(thread, master, { listed })
    if (master) this.bringIn(sessionId)
    for (const listener of this.pinListeners) listener(sessionId, master)
  }

  /** A Work chat pinned as a master, by him or by its own start (selfPin), takes the threads it started before the
   *  pin into its batch: `earlierStarts` picks them inside its fence (work/scope.ts) and the engine joins them with
   *  no end and no report (batch.ts `joinEarlier`). A code master takes none. Returns the ids that joined. */
  private bringIn(masterId: string): string[] {
    const master = this.store.getSession(masterId)
    const engine = batches()
    // `earlierStarts` answers none for a code master: no row is read for one.
    if (!master || !engine || sessionScopeOf(master) !== 'work') return []
    const starts = earlierStarts(this.scopeFacts(), master, this.everyRow())
    return starts.length ? engine.joinEarlier(masterId, starts.map((t) => t.id)) : []
  }

  private readonly pinListeners = new Set<(sessionId: string, master: boolean) => void>()
  /** A thread pinned as a master or unpinned (`setMaster`): the batch engine reviews a master pinned again (batch.ts). */
  onPin(listener: (sessionId: string, master: boolean) => void): () => void {
    this.pinListeners.add(listener)
    return () => this.pinListeners.delete(listener)
  }

  /** The harness's prompt and tool set were built at its spawn
   *  (mechanicsFor, the batch tools), and the harness boots eagerly at
   *  create, before any pin. Pinned or unpinned once booted with no turn
   *  running, the thread loses its handle, so its next send spawns a
   *  harness that knows what it is; pinned while it boots, or pinned or
   *  unpinned mid-turn (a chat that pins itself always is), it hears the
   *  change in the conversation (into the live turn, else ahead of its
   *  next message), and a handle that sat through the change is put down
   *  at its next turn start (pinMoved), so that turn's harness carries it.
   *  A pin that undoes a held unpin, or the reverse, withdraws the stale
   *  line. Without this the master's model was never told what a batch
   *  thread is and called an adopted thread "not part of my batch" (V1
   *  M4). `thread` is the row before the change. */
  private heardPin(thread: SessionMeta, master: boolean, opts: { self?: boolean; listed?: boolean } = {}): void {
    const sessionId = thread.id
    const booted = this.handles.has(sessionId)
    const up = booted || this.starting.has(sessionId)
    this.dropNotices(sessionId, master ? (t) => t.startsWith('<master-unpinned>') : (t) => t.startsWith('<master-pinned>'))
    // Unpinned, a master watching its batch has nothing to watch: idle. One with tasks of its own watches those, on the
    // harness they run in, and hears the change as a thread mid-turn does.
    const unwatched = !master && thread.status === 'watching' && !this.watching.get(sessionId)?.length
    if (unwatched) this.append(sessionId, { type: 'status', status: 'idle' })
    const dropped = booted && (thread.status === 'idle' || unwatched)
    if (dropped) void this.dropHandle(sessionId)
    else if (booted) this.pinMoved.add(sessionId)
    // Codex and Muse resume their own session and never read a prompt again: once past their first message (which carries the
    // master block itself), they hear the change in the conversation, held for the next message when no turn runs.
    const resumes = thread.provider !== 'claude' && this.store.hasUserText(sessionId)
    if ((up && !dropped) || resumes)
      this.whisper(
        sessionId,
        // The batch tools are behind tool search only on a harness that listed them deferred: a chat that could pin itself (`listed`, apptools.ts batchToolsFor).
        masterPinNotice(master, { self: opts.self, ...(thread.provider === 'claude' && opts.listed ? { deferred: batchToolsFor({ master: false, fenced: fencedSession(thread), whole: wholeMaster((id) => this.store.getSession(id), thread), mayPin: true }) } : {}), mechanics: masterMechanicsFor(thread) })
      )
  }

  /** May this chat still pin itself by starting a thread: the rule (`chatPinsItself`) and no "Remove as master" of
   *  his on it. Its harness lists the batch tools only then (apptools.ts `mayPin`). */
  mayPinItself(thread: SessionMeta): boolean {
    return chatPinsItself(thread) && !this.store.getSetting(masterDeclinedKey(thread.id))
  }

  /** A chat that starts a thread is a master from that start
   *  (docs/master-threads.md "A chat pins itself"): since November every
   *  chat that started a thread was one, pinned by hand. Called by
   *  app_start_thread before the create, so the new thread carries the
   *  chat's id; the pin is on the row at once, told to the thread only
   *  once the start went through (`started`), and taken back when it did not
   *  (`refused`), so a refused start leaves a chat a chat. Told, a Work
   *  chat takes in what it started before (`bringIn`). Null when the rule
   *  does not hold (`chatPinsItself`): a marked code chat, a chat that is
   *  itself in a batch (its starts follow that batch), a code chat with no
   *  project (its batch runs its steps on a project; a Work master's runs
   *  none), and one he unpinned. */
  selfPin(sessionId: string): { started(): void; refused(): void } | null {
    let pending = this.selfPins.get(sessionId)
    const thread = pending?.thread ?? this.store.getSession(sessionId)
    if (!thread) return null
    if (!pending) {
      if (!this.mayPinItself(thread)) return null
      this.store.updateSession(sessionId, { isMaster: true })
      this.selfPins.set(sessionId, (pending = { thread, out: 0, told: false }))
    }
    // Starts of one turn share the pin: the first to go through tells it, and it is taken back only when all of them failed.
    const pin = pending
    pin.out++
    // His own unpin while a start was under way stands: nothing is told, and nothing is taken back twice.
    const still = (): SessionMeta | null => {
      const now = this.store.getSession(sessionId)
      return now?.isMaster && !this.store.getSetting(masterDeclinedKey(sessionId)) ? now : null
    }
    const tell = (): void => {
      const now = still()
      if (!now || pin.told) return
      pin.told = true
      this.notifyMeta(now)
      this.heardPin(thread, true, { self: true, listed: true })
      this.bringIn(sessionId)
    }
    const settled = (): void => {
      if (--pin.out === 0 && this.selfPins.get(sessionId) === pin) this.selfPins.delete(sessionId)
    }
    return {
      started: () => {
        tell()
        settled()
      },
      refused: () => {
        settled()
        if (pin.told || pin.out > 0 || !still()) return
        // A batch thread exists all the same (one made that failed its first turn): the chat is its master.
        if ((batches()?.members(sessionId).length ?? this.batchChildren(sessionId).length) > 0) return tell()
        // Another push of this row may have carried the pin while the start was under way: the clients hear it is gone.
        const back = this.store.updateSession(sessionId, { isMaster: false })
        if (back) this.notifyMeta(back)
      }
    }
  }
  /** Whether each thread carries the unreported mark (BATCH_UNREPORTED_PREFIX), read once a thread. */
  private readonly unreportedIds = new Map<string, boolean>()
  private isUnreported(sessionId: string): boolean {
    let marked = this.unreportedIds.get(sessionId)
    if (marked === undefined) this.unreportedIds.set(sessionId, (marked = this.store.getSetting(BATCH_UNREPORTED_PREFIX + sessionId) !== null))
    return marked
  }
  private setUnreported(sessionId: string, marked: boolean): void {
    if (this.isUnreported(sessionId) === marked) return
    this.unreportedIds.set(sessionId, marked)
    this.store.setSetting(BATCH_UNREPORTED_PREFIX + sessionId, marked ? '1' : null)
  }

  /** A chat's pin while the starts that set it are still out (selfPin): the row before the pin, how many starts are out, whether the thread was told. */
  private selfPins = new Map<string, { thread: SessionMeta; out: number; told: boolean }>()

  /** An existing root thread joins a master's batch (batch.ts adopt): its
   *  masterId, and its startedBy when it had none. `earlier` is the join for work done before the pin (batch.ts
   *  `joinEarlier`): the thread did nothing now and its master hears nothing of it, so its row keeps its own time
   *  (its unread mark, its place by last activity, its age) and the row is marked as never reported. */
  setBatchMembership(sessionId: string, masterId: string, opts?: { earlier?: boolean; sameJob?: boolean }): void {
    const thread = this.store.getSession(sessionId)
    if (!thread) throw new Error(`unknown session: ${sessionId}`)
    if (this.store.sisterOf(sessionId) || this.store.sisterOf(masterId)) throw new Error(SISTER_REFUSED)
    // `sameJob`: another of his computers adopts a thread of its master's own job, checked by the call (crossHostThreads.ts thread.adopt).
    if (!(opts?.sameJob && !this.store.getSession(masterId))) this.assertBatchScope(thread, masterId)
    const next = this.store.updateSession(sessionId, { masterId, ...(thread.startedBy ? {} : { startedBy: masterId }) }, { keepTime: !!opts?.earlier })
    // Settled when it joined: nobody told the master its result. One still at work ends in front of the master.
    if (opts?.earlier && (thread.status === 'idle' || thread.status === 'done')) this.setUnreported(sessionId, true)
    if (next) this.notifyMeta(next)
    // It ran before it joined: at its next turn it hears the master's standing rules whole (masterRules.ts).
    this.masterRules.adopted(sessionId)
    // And its batch, once, as a thread of the batch opens knowing it (batchContext.ts).
    if (this.store.hasUserText(sessionId)) this.store.setSetting(BATCH_OWED_PREFIX + sessionId, '1')
  }

  /** A batch thread's `<batch-context>` (batchContext.ts): null outside every batch. */
  private batchBlockOf(meta: SessionMeta): Promise<string | null> {
    const masterId = meta.parentId ? null : meta.masterId
    if (!masterId) return Promise.resolve(null)
    const master = this.store.getSession(masterId) ?? null
    return batchContext({
      reader: meta,
      master,
      masterHost: master ? null : farMasterHost(meta, (id) => this.store.getSession(id) ?? null),
      threads: this.indexOf().byMaster.get(masterId) ?? [],
      reach: (s) => this.reachOf(meta, s)
    })
  }

  /** A thread's batch is gone (its master's host says so, crossHost.child `known: false`): it is a thread of his own
   *  from here, with no master to hold or review its landing. Only while it still names that master. */
  leaveBatch(sessionId: string, masterId: string): void {
    if (this.store.getSession(sessionId)?.masterId !== masterId) return
    this.setUnreported(sessionId, false)
    const next = this.store.updateSession(sessionId, { masterId: null })
    if (next) this.notifyMeta(next)
  }

  /**
   * A batch holds threads of one scope (work/scope.ts): a master steers its
   * batch threads, so a Work master with a code thread in its batch would
   * reach the person's own MCP servers through it, and a code master would
   * be instructing a Work thread. A master this host does not hold (another
   * host's) takes no Work thread, and of marked code threads only one that
   * came across a link from another host: its starter's host, which holds
   * the master, put it in that batch by its own rule (`batchMembershipOf`).
   * And what a thread of that batch starts here joins it with its starter: a thread of the same job, in the job or in
   * one of its repos. The master's host let the starter in, and is told of this one (crossHost.child).
   */
  private assertBatchScope(thread: SessionMeta, masterId: string, cameAcross = false): void {
    const master = this.store.getSession(masterId)
    const facts = this.scopeFacts()
    // `cameAcross`: the create was another host's start across a link (crossHostThreads.ts startLinkedCode), which stamped the mark itself.
    const farMarked = marked(thread) && (cameAcross || thread.linkFrom!.host !== hostOf(facts))
    const starter = !master && thread.startedBy ? this.store.getSession(thread.startedBy) : null
    // The starter's batch as a start reads it: a subagent's is its root's (orchestration.ts `batchMembershipFrom`).
    const joins = starter && batchMembershipOf(starter)
    if (joins && 'masterId' in joins && joins.masterId === masterId && sameJobThreads(facts, starter, thread)) return
    if (!master ? sessionScopeOf(thread) !== 'work' && (!marked(thread) || farMarked) : batchMayHold(facts, master, thread)) return
    throw new WorkRefused("refused: a job's master holds the threads of its own job, in the job and in the repos linked to it, and a job's thread joins no batch but its own job's or a linked repo's.")
  }

  setWorkspacePreamble(workspaceId: string, preamble: string | null, enabled: boolean): void {
    if (!this.store.listWorkspaces().some((w) => w.id === workspaceId)) throw new Error(`unknown workspace: ${workspaceId}`)
    this.store.setWorkspacePreamble(workspaceId, normalizePreamble(preamble), enabled)
    this.notifyCatalog('workspaces')
  }

  /** The workspace's design system, or null to clear it (shared/designSystem.ts); pushes only a change. */
  setWorkspaceDesignSystem(workspaceId: string, designSystem: DesignSystem | null): void {
    const ws = this.store.listWorkspaces().find((w) => w.id === workspaceId)
    if (!ws) throw new Error(`unknown workspace: ${workspaceId}`)
    if (JSON.stringify(ws.designSystem ?? null) === JSON.stringify(designSystem)) return
    this.store.setWorkspaceDesignSystem(workspaceId, designSystem)
    this.notifyCatalog('workspaces')
  }

  setWorkspaceAccounts(workspaceId: string, pins: AccountPins): void {
    if (!this.store.listWorkspaces().some((w) => w.id === workspaceId)) throw new Error(`unknown workspace: ${workspaceId}`)
    this.store.setWorkspaceAccounts(workspaceId, pins)
    this.notifyCatalog('workspaces')
    const projects = new Set(this.store.listProjects().filter((p) => p.workspaceId === workspaceId).map((p) => p.id))
    this.expectAccountsUnder((s) => (s.projectId ? projects.has(s.projectId) : s.workspaceId === workspaceId))
  }

  /** Switch a worktree project's checkout to another branch (existing or
   *  new from baseRef) and record it. Local projects follow the checkout
   *  and can't be switched from here. */
  async setProjectBranch(projectId: string, branch: string, baseRef?: string): Promise<void> {
    const p = this.store.getProject(projectId)
    if (!p) throw new Error(`unknown project: ${projectId}`)
    if (p.mode !== 'worktree') throw new Error('only worktree projects can switch branches')
    const local = await switchBranch(p.cwd, branch, { baseRef })
    this.store.setProjectBranch(projectId, local)
    this.notifyCatalog('projects')
  }

  /** Tear down the chosen git leftovers of a worktree project. Runs
   *  against the workspace repo; order matters — a branch can't die while
   *  its worktree has it checked out. Touches no setting. */
  async cleanupProjectGit(projectId: string, cleanup: ProjectCleanup): Promise<void> {
    const p = this.store.getProject(projectId)
    if (!p || p.mode !== 'worktree') return
    const ws = this.store.listWorkspaces().find((w) => w.id === p.workspaceId)
    if (!ws) return
    if (cleanup.worktree || cleanup.localBranch) {
      // Engines rooted in the worktree die first — a survivor's restart
      // would respawn from the deleted directory.
      await stopProjectLsp(projectId)
      await removeWorktree(ws.path, p.cwd)
    }
    if (cleanup.localBranch && p.branch) await deleteLocalBranch(ws.path, p.branch)
    if (cleanup.remoteBranch && p.branch) await deleteRemoteBranch(ws.path, p.branch)
  }

  async archiveProject(
    projectId: string,
    archived: boolean,
    cleanup?: ProjectCleanup
  ): Promise<void> {
    if (archived && cleanup) await this.cleanupProjectGit(projectId, cleanup)
    this.store.setProjectArchived(projectId, archived)
    this.touchProjectSettings(projectId)
  }

  async deleteProject(projectId: string, cleanup?: ProjectCleanup): Promise<void> {
    if (cleanup) await this.cleanupProjectGit(projectId, cleanup)
    await this.deleteProjectSessions(projectId)
    this.store.deleteProject(projectId)
    this.store.setSetting(`turn-pass:project:${projectId}`, null)
    this.notifyCatalog('projects')
  }

  private async deleteProjectSessions(projectId: string): Promise<void> {
    for (const s of this.store.sessionsOfProject(projectId)) {
      if (!s.parentId) await this.delete(s.id) // roots cascade to children
    }
  }

  /** Rows read off the loop on the reader worker, cut in SQL (Store.readRows): the mirror's read. */
  readLogRows(sessionId: string, opts: Parameters<Store['readRows']>[1]): Promise<EventRow[]> {
    return this.store.readRows(sessionId, opts)
  }

  eventsAfter(sessionId: string, afterSeq: number): EventRow[] {
    return this.store.eventsAfter(sessionId, afterSeq)
  }

  /** Up to `limit` rows after `afterSeq` (the remote resume probe). */
  eventsRange(sessionId: string, afterSeq: number, limit: number): EventRow[] {
    return this.store.eventsRange(sessionId, afterSeq, limit)
  }

  /** One persisted row whole (`session.rowBody`), or null. */
  eventAt(sessionId: string, seq: number): EventRow | null {
    return this.store.eventAt(sessionId, seq)
  }

  /** A window of the log, tail-first when asked (see `Store.events`). */
  events(sessionId: string, opts: { afterSeq?: number; beforeSeq?: number; tail?: number; limit?: number }): EventRow[] {
    return this.store.events(sessionId, opts)
  }

  sisterEventsAsync(sessionId: string, opts: { beforeSeq?: number; maxExchanges?: number } = {}): Promise<{ rows: EventRow[]; hasMore: boolean }> {
    return this.store.sisterEventsAsync(sessionId, opts)
  }

  /** The log window read on the reader worker, with the profile's byte budget. */
  eventsAsync(sessionId: string, opts: RemoteEventRead): Promise<EventsPage>
  eventsAsync(sessionId: string, opts: EventWindow): Promise<EventRow[]>
  eventsAsync(sessionId: string, opts: EventWindow | RemoteEventRead): Promise<EventRow[] | EventsPage> {
    return this.store.eventsAsync(sessionId, opts)
  }

  /** The newest `limit` rows, oldest first (a pending prompt sits here). */
  lastEvents(sessionId: string, limit: number): EventRow[] {
    return this.store.lastEvents(sessionId, limit)
  }

  // ── orchestration rules & thread defaults (global + workspace) ─────

  /** Structured orchestration rules for a scope; null = not set there
   *  (global falls back to defaults at the call site, a workspace to
   *  the global rules). */
  getOrchestrationRules(workspaceId: string | null): OrchestrationRules | null {
    const key = workspaceId ? `orchestration-rules:${workspaceId}` : 'orchestration-rules'
    const rules = parseRules(this.store.getSetting(key))
    // A copy saved while a missing model meant approved is written out
    // whole once (`explicitModels`); from then on a missing model is off,
    // save a catalog row the copy has never seen (`withNewRowDefaults`).
    if (!rules || this.store.getSetting(`${key}:explicit`)) return rules && withNewRowDefaults(rules)
    const upgraded = explicitModels(rules)
    this.store.setSetting(key, JSON.stringify(upgraded))
    this.store.setSetting(`${key}:explicit`, '1')
    return withNewRowDefaults(upgraded)
  }

  /** null clears: global reverts to defaults, an override goes away.
   *  Applies to orchestrators started after the change (resume keeps
   *  running ones on the old prompt until they idle out). */
  setOrchestrationRules(workspaceId: string | null, rules: OrchestrationRules | null): void {
    const key = workspaceId ? `orchestration-rules:${workspaceId}` : 'orchestration-rules'
    this.store.setSetting(`${key}:explicit`, rules ? '1' : null)
    // `seen` only grows: a copy from a peer that drops the field keeps the stored one's.
    this.setSyncedSetting(key, rules ? JSON.stringify(mergeSeen(parseRules(this.store.getSetting(key)), rules)) : null)
  }

  /** Thread defaults for a scope; null = not set there. */
  getThreadDefaults(workspaceId: string | null): ThreadDefaults | null {
    const key = workspaceId ? `thread-defaults:${workspaceId}` : 'thread-defaults'
    return parseDefaults(this.store.getSetting(key))
  }

  setThreadDefaults(workspaceId: string | null, defaults: ThreadDefaults | null): void {
    const key = workspaceId ? `thread-defaults:${workspaceId}` : 'thread-defaults'
    this.setSyncedSetting(key, defaults ? JSON.stringify(defaults) : null)
  }

  /** RulesSync keeps one copy of shared settings across hosts:
   *  a change re-sends the workspaces push, which a linked Mac follows. */
  private setSyncedSetting(key: string, value: string | null): void {
    if (this.store.getSetting(key) === value) return
    this.store.setSetting(key, value)
    this.notifyCatalog('workspaces')
  }

  /** His kinds of review and which each kind of work gets (shared/reviewBook.ts); null until he saves a book. */
  getReviewBook(): ReviewBook | null {
    return parseBook(this.store.getSetting(REVIEW_BOOK_KEY))
  }

  setReviewBook(book: ReviewBook | null): void {
    this.setSyncedSetting(REVIEW_BOOK_KEY, book ? JSON.stringify(book) : null)
  }

  /** His order of computers, the release Mac and each computer's mark (shared/hostOrder.ts); null until he saves a set. */
  getHostSettings(): HostSettings | null {
    const order = this.store.getSetting('hosts.order')
    const releaseMac = this.store.getSetting('hosts.releaseMac')
    const marks = this.store.getSetting(HOSTS_MARKS_KEY)
    const balance = this.store.getSetting(HOSTS_BALANCE_KEY)
    const held = this.store.getSetting(HOSTS_HELD_KEY)
    if (order === null && releaseMac === null && marks === null && balance === null && held === null) return null
    const json = (raw: string | null, empty: unknown): unknown => {
      try {
        return JSON.parse(raw ?? '')
      } catch {
        return empty
      }
    }
    const read = HostSettingsSchema.safeParse({ order: json(order, []), releaseMac })
    return { ...(read.success ? read.data : { order: [], releaseMac }), marks: readMarks(json(marks, {})), balance: balance !== 'off', held: parseIds(held) }
  }

  setHostSettings(settings: HostSettings | null): void {
    const order = settings ? JSON.stringify(settings.order) : null
    const releaseMac = settings?.releaseMac ?? null
    // A set with no marks (an older Docket, the order's own editor) keeps those stored; an empty record clears them.
    const marks = !settings
      ? null
      : settings.marks === undefined
        ? this.store.getSetting(HOSTS_MARKS_KEY)
        : Object.keys(settings.marks).length
          ? JSON.stringify(settings.marks)
          : null
    // "Balance across my computers" is kept the same way: a set that does not say it leaves it as stored.
    const balance = !settings ? null : settings.balance === undefined ? this.store.getSetting(HOSTS_BALANCE_KEY) : settings.balance ? null : 'off'
    const held = !settings ? null : settings.held === undefined ? this.store.getSetting(HOSTS_HELD_KEY) : settings.held.length ? JSON.stringify(settings.held) : null
    if (
      this.store.getSetting('hosts.order') === order &&
      this.store.getSetting('hosts.releaseMac') === releaseMac &&
      this.store.getSetting(HOSTS_MARKS_KEY) === marks &&
      this.store.getSetting(HOSTS_BALANCE_KEY) === balance &&
      this.store.getSetting(HOSTS_HELD_KEY) === held
    )
      return
    this.store.setSetting('hosts.order', order)
    this.store.setSetting('hosts.releaseMac', releaseMac)
    this.store.setSetting(HOSTS_MARKS_KEY, marks)
    this.store.setSetting(HOSTS_BALANCE_KEY, balance)
    this.store.setSetting(HOSTS_HELD_KEY, held)
    this.notifyCatalog('workspaces')
  }

  // ── plans: what happens when a plan is complete (planFlow.ts) ────────

  /** The plan settings stored at a scope (null = unset there). */
  getPlanSettings(projectId: string | null): PlanSettings | null {
    return getPlanSettings(this.store, projectId)
  }

  setPlanSettings(projectId: string | null, settings: PlanSettings | null): void {
    if (projectId) {
      setPlanSettings(this.store, projectId, settings)
      this.touchProjectSettings(projectId)
    } else {
      setPlanSettings({ setSetting: (key, value) => this.setSyncedSetting(key, value) }, null, settings)
    }
  }

  /** What applies to a project: override → global → defaults. */
  resolvePlanSettings(projectId: string | null): PlanSettings {
    return resolvePlanSettings(this.store, projectId)
  }

  /** The planner's `plan_complete`: stamp the plan and say what follows. */
  async completePlan(sessionId: string, args: { summary?: string } = {}): Promise<CompleteResult> {
    const result = await completePlan(this.planFlow(), sessionId, args)
    // Complete as the file reads now: only a change after this call reopens it.
    if (typeof result !== 'string' && this.planAtTurnStart.has(sessionId)) this.snapshotPlan(sessionId)
    return result
  }

  /** Start the implementation thread from a finished plan (the plan view,
   *  the wire's plan.implement); the auto path calls the same function. */
  implementPlan(planId: string, opts: ImplementOptions = {}): Promise<SessionMeta> {
    return implementPlan(this.planFlow(), planId, opts, 'manual')
  }

  /** This host's name, as notices name it; set by the server. */
  hostName: () => string = () => 'this host'

  /** Reads an `@thread:<host>:<id>` reference from its host
   *  (crossHostAgents.readThread); null from it means the id is this host.
   *  Set by the server; absent, a foreign reference resolves locally or not at all. */
  readForeignThread: ((caller: SessionMeta, environmentId: string, sessionId: string) => Promise<ForeignThreadRead | null>) | null = null
  /** The cap of the host that started a thread here, set by the server (crossHostThreads.ts `callerCap`); the scheduler holds its first start at it. */
  callerCap: ((sessionId: string) => CallerCap | null) | null = null
  /** Take a stopped tree's far threads still queued on their hosts out of line, set by the server (crossHostAgents.ts `cancelQueued`). */
  stopFar: ((ids: string[]) => Promise<void>) | null = null

  /** The workspace a thread is in: its project's, else its own row's. A project that is gone is a home of its own, never Work Chats. */
  /** The design system the thread's workspace names; null where it names none. */
  private designSystemOf(s: SessionMeta): DesignSystem | null {
    const id = this.workspaceIdOf(s)
    return id ? (this.store.listWorkspaces().find((w) => w.id === id)?.designSystem ?? null) : null
  }

  private workspaceIdOf(s: SessionMeta): string | null {
    return s.projectId ? (this.store.getProject(s.projectId)?.workspaceId ?? `gone:${s.projectId}`) : (s.workspaceId ?? null)
  }

  /** The registry as the plan flow reads it. */
  private planFlow(): PlanFlowRegistry {
    return {
      get: (id) => this.closed ? null : this.get(id),
      listSessions: () => this.closed ? [] : this.everyRow(),
      getSetting: (key) => this.closed ? null : this.store.getSetting(key),
      setSetting: (key, value) => { if (!this.closed) this.store.setSetting(key, value) },
      startWith: (input, text, opts) => this.closed ? Promise.reject(new BootStopped()) : this.startWith(input, text, opts),
      patch: (id, patch) => {
        if (this.closed) return null
        const next = this.store.updateSession(id, patch)
        if (next) this.notifyMeta(next)
        return next
      },
      append: (id, event) => this.append(id, event),
      setArchived: (id, archived) => this.closed ? Promise.resolve() : this.setArchived(id, archived),
      deliverAgentReport: (id, report) => this.deliverAgentReport(id, report),
      hostName: () => this.hostName(),
      workspaceOf: (x) => this.workspaceIdOf(x),
      reads: (reader, thread) => readsNow(this.scopeFacts(), reader, thread),
      buildRow: (masterId) => this.masterRules.pickFor(masterId, 'implementer'),
      floorHeld: (provider, model, asked) => this.floorHeld(provider, model, asked),
      log: (line) => console.log(line)
    }
  }

  /** Review before merge (shared/review.ts): the global set, or one
   *  project's whole-object override; null = not set there. */
  getReviewSettings(projectId: string | null): ReviewSettings | null {
    const key = projectId ? `review:project:${projectId}` : 'review'
    return parseReviewSettings(this.store.getSetting(key))
  }

  setReviewSettings(projectId: string | null, settings: ReviewSettings | null): void {
    const key = projectId ? `review:project:${projectId}` : 'review'
    const value = settings ? JSON.stringify(settings) : null
    if (projectId) {
      this.store.setSetting(key, value)
      this.touchProjectSettings(projectId)
    } else {
      this.setSyncedSetting(key, value)
    }
  }

  /** The set a project's threads run under: its override → global → defaults. */
  effectiveReview(projectId: string | null): ReturnType<typeof effectiveReviewSettings> {
    return effectiveReviewSettings(projectId ? this.getReviewSettings(projectId) : null, this.getReviewSettings(null))
  }

  /** Completed-turn pass for a workspace; null = not configured. */
  getTurnPass(workspaceId: string): TurnPass | null {
    return parseTurnPass(this.store.getSetting(`turn-pass:${workspaceId}`))
  }

  setTurnPass(workspaceId: string, pass: TurnPass | null): void {
    this.store.setSetting(`turn-pass:${workspaceId}`, pass ? JSON.stringify(pass) : null)
  }

  /** A project's override of the workspace pass; null = inherits. An
   *  all-off pass is a real override: that project runs nothing. */
  getProjectTurnPass(projectId: string): TurnPass | null {
    return parseTurnPass(this.store.getSetting(`turn-pass:project:${projectId}`))
  }

  setProjectTurnPass(projectId: string, pass: TurnPass | null): void {
    this.store.setSetting(`turn-pass:project:${projectId}`, pass ? JSON.stringify(pass) : null)
    this.touchProjectSettings(projectId)
  }

  /** Build command for a workspace (Build rail); null = not configured. */
  getBuild(workspaceId: string): BuildConfig | null {
    return parseBuildConfig(this.store.getSetting(`build:${workspaceId}`))
  }

  setBuild(workspaceId: string, config: BuildConfig | null): void {
    this.store.setSetting(`build:${workspaceId}`, config ? JSON.stringify(config) : null)
  }

  /** A project's override of the workspace build; null = inherits. */
  getProjectBuild(projectId: string): BuildConfig | null {
    return parseBuildConfig(this.store.getSetting(`build:project:${projectId}`))
  }

  setProjectBuild(projectId: string, config: BuildConfig | null): void {
    this.store.setSetting(`build:project:${projectId}`, config ? JSON.stringify(config) : null)
    this.touchProjectSettings(projectId)
  }

  /** What a project builds with: override → workspace → detected → null.
   *  `cwd` is the checkout detection looks at (another branch's worktree). */
  async effectiveBuild(projectId: string, cwd?: string): Promise<EffectiveBuild | null> {
    if (this.closed) return null
    const project = this.store.getProject(projectId)
    if (!project) return null
    const own = this.getProjectBuild(projectId)
    if (own) return { ...own, source: 'project' }
    const ws = this.getBuild(project.workspaceId)
    if (ws) return { ...ws, source: 'workspace' }
    const detected = await detectBuild(cwd ?? project.cwd)
    if (this.closed) return null
    return detected ? { ...detected, source: 'detected' } : null
  }

  /** Appshot capture settings — global, defaults until the user changes them. */
  getAppshotSettings(): AppshotSettings {
    const raw = this.store.getSetting('appshots')
    if (raw) {
      const parsed = AppshotSettingsSchema.safeParse(JSON.parse(raw))
      if (parsed.success) return parsed.data
    }
    return DEFAULT_APPSHOT_SETTINGS
  }

  setAppshotSettings(settings: AppshotSettings): void {
    this.store.setSetting('appshots', JSON.stringify(settings))
    for (const fn of this.appshotListeners) fn(settings)
  }

  private appshotListeners = new Set<(settings: AppshotSettings) => void>()

  /** Main's capture triggers follow the settings: the key he holds and what a double ⌘ does (src/main/aim). */
  onAppshotSettings(fn: (settings: AppshotSettings) => void): () => void {
    this.appshotListeners.add(fn)
    return () => void this.appshotListeners.delete(fn)
  }

  /** Whether the one first-boot permission prompt has already fired (ever). */
  getAppshotPrompted(): boolean {
    return this.store.getSetting('appshots-prompted') !== null
  }

  markAppshotPrompted(): void {
    this.store.setSetting('appshots-prompted', '1')
  }

  /** What a new thread starts with here: workspace override → global → built-in. */
  resolveThreadDefaults(workspaceId: string | null): ThreadDefaults {
    return (
      (workspaceId ? this.getThreadDefaults(workspaceId) : null) ??
      this.getThreadDefaults(null) ??
      DEFAULT_THREAD_DEFAULTS
    )
  }

  /** What a reader's model may have of a thread here, a grant read from a copy confirmed with the job's own host
   *  (work/scope.ts `reachConfirmed`, A R9-S2): the links alone, as a parent's wait and every write path ask it. */
  reachOf(reader: SessionMeta, thread: SessionMeta): Promise<Reach> {
    return reachConfirmed(this.scopeFacts(), { session: reader }, thread, this.linkPull)
  }

  /** What an explicit read gives (work/scope.ts `readAnswer`), and why it gives nothing: for the thread reads alone. */
  readAnswerOf(reader: SessionMeta, thread: SessionMeta): Promise<ReadAnswer> {
    return this.readPass(reader)(thread)
  }
  /** The same for every thread of one list or search: the workspaces read once, each job's host asked once. */
  readPass(reader: SessionMeta): (thread: SessionMeta) => Promise<ReadAnswer> {
    const facts = oncePass(this.scopeFacts())
    const pull = pullOnce(this.linkPull)
    return (thread) => readAnswer(facts, { session: reader }, thread, pull)
  }
  async readReachOf(reader: SessionMeta, thread: SessionMeta): Promise<Reach> {
    return (await this.readAnswerOf(reader, thread)).reach
  }

  /** The rows Work's scope rule reads (work/scope.ts). */
  /**
   * Whether a thread is the one kind now (docs/agents/workspace-links.md): it carries its job's stamp (`kindJobOf`, at
   * its birth or by the backfill), his switch for that job is not off (`oneKindNow`), and nothing narrows it. Asked each
   * time: off, it is the older walled kind for every start, subagent and batch it makes from then on.
   */
  private kindLive(sessionId: string): boolean {
    const job = this.store.oneKindJobOf?.(sessionId)
    return !!job && !!this.oneKindNow?.(job) && !this.narrowingOf?.(sessionId).length
  }

  /** `kindLive` after asking the job's home afresh (a stand-in's word may be old; a silent home leaves its last word). */
  private async kindLiveNow(sessionId: string): Promise<boolean> {
    const jobId = this.store.oneKindJobOf?.(sessionId)
    const job = jobId ? this.store.listWorkspaces().find((w) => w.id === jobId) : undefined
    if (!job) return false
    await this.oneKindAt?.(job).catch(() => {})
    return this.kindLive(sessionId)
  }

  /**
   * The job a thread carries the stamp of, or null: a Work thread of a job, or a project thread whose job this host
   * holds (its own row, or its stand-in for the home the mark names), in a job that is not withheld. A subagent, a
   * moved thread and one a relay started here are judged by the same rule as any other: none needs a parent's stamp.
   * Never a reviewer or a thread under one (they read text that is not his), a Work Chat (no job), a free code thread
   * or his own thread from a job (`by: 'owner'`): none of those has the fence the kind grows from.
   */
  private kindJobOf(meta: SessionMeta, workHome: WorkspaceMeta | null): WorkspaceMeta | null {
    if (meta.agentType === 'reviewer' || !fencedSession(meta)) return null
    for (let at = meta.parentId, hops = 0; at && hops < 32; hops++) {
      const up = this.store.getSession(at)
      if (!up) break
      if (up.agentType === 'reviewer') return null
      at = up.parentId
    }
    const from = meta.linkFrom
    const here = hostOf(this.scopeFacts())
    const job = sessionScopeOf(meta) === 'work'
      ? workHome
      : projectThread(meta)
        ? this.store.listWorkspaces().find((w) => workspaceKindOf(w) === 'work' && w.sector === from!.projectSector && (from!.host === here ? w.id === from!.workspaceId : w.home === from!.host)) ?? null
        : null
    return job && workspaceKindOf(job) === 'work' && !ONE_KIND_WITHHELD.includes(job.sector ?? '') ? job : null
  }

  /** A new thread's stamp: its job, and whether his switch is on now (asked at the job's home; a silent one reads as its
   *  last word, else on). Null where Work is not mounted: no thread is the kind there. */
  private async oneKindJob(meta: SessionMeta, workHome: WorkspaceMeta | null): Promise<{ id: string; on: boolean } | null> {
    const job = this.oneKindAt ? this.kindJobOf(meta, workHome) : null
    if (!job) return null
    const on = await this.oneKindAt!(job).catch(() => !!this.oneKindNow?.(job.id))
    return { id: job.id, on }
  }

  /**
   * Every thread, not only new ones: stamp each thread here that the birth rule makes the kind and that has no stamp
   * (a thread from before the kind, or before it was on by default). Run when Work mounts; a second run stamps
   * nothing. No text is read here: a project thread's repo files come at its next spawn (`kindTextDue`). A harness
   * already up is put down at its next turn start, never mid-turn. Answers how many it stamped.
   */
  backfillOneKind(): number {
    return this.stampFromBefore(this.store.unstampedFenced())
  }

  /** The stamp for threads whose rows came some other way than `create` (from before the kind, or moved here from
   *  another computer, sessionMove.ts): each by the birth rule, once. */
  private stampFromBefore(ids: readonly string[]): number {
    if (!this.oneKindAt) return 0
    const facts = this.scopeFacts()
    let stamped = 0
    for (const id of ids) {
      const meta = this.store.getSession(id)
      if (!meta || this.store.isOneKind(id)) continue
      const home = sessionScopeOf(meta) === 'work' ? workHomeOfSession(facts, meta) : null
      const job = this.kindJobOf(meta, typeof home === 'string' ? null : home)
      if (!job) continue
      this.store.markOneKind(id, job.id, null)
      this.kindRearm(meta)
      stamped++
    }
    return stamped
  }

  /**
   * Why a Work thread of the kind cannot start a project thread in the repo it names, here and now, or null: what a
   * project thread's birth and every later spawn ask (`projectSites.confirm`: the job's row, its sector, its live link
   * to the repo, and this computer signed in for the job). Where that fails the start is the older marked thread until
   * the job answers (`keepLateJob`), and an unlinked repo is refused by the same rule as before. Null where the start is no
   * Work thread's into a repo, and where nothing here confirms project threads (Work's stand-in calls not mounted).
   */
  private async kindStartBlock(starterId: string, project: ProjectMeta | null, workspace: WorkspaceMeta | null): Promise<LateJob | null> {
    const starter = this.store.getSession(starterId)
    if (!starter || sessionScopeOf(starter) !== 'work' || !this.projectSites) return null
    const facts = this.scopeFacts()
    const job = workHomeOfSession(facts, starter)
    const named = project ? this.store.listWorkspaces().find((w) => w.id === project.workspaceId) : workspace
    if (typeof job === 'string' || !job.sector || !named || workspaceKindOf(named) === 'work') return null
    const born = { ...starter, scope: 'code' as const, projectId: project?.id ?? null, workspaceId: named.id, linkFrom: { host: hostOf(facts), workspaceId: job.id, by: 'thread' as const, projectSector: job.sector } }
    try {
      await this.projectSites.confirm(born)
      return null
    } catch (err) {
      return { sector: job.sector, why: whyOf(err) }
    }
  }

  /** Why a code thread a job's thread started here has no job's tools yet, kept on disk until it has them. */
  lateJobOf(sessionId: string): LateJob | null {
    const kept = this.store.getSetting(LATE_JOB_PREFIX + sessionId)
    return kept ? (JSON.parse(kept) as LateJob) : null
  }
  lateJobIds(): string[] {
    return [...this.store.settingsWithPrefix(LATE_JOB_PREFIX).keys()].map((key) => key.slice(LATE_JOB_PREFIX.length))
  }
  dropLateJob(sessionId: string): void {
    this.store.setSetting(LATE_JOB_PREFIX + sessionId, null)
  }

  /** Keeps it, and tells the thread ahead of its first message. */
  private keepLateJob(meta: SessionMeta, late: LateJob): void {
    this.store.setSetting(LATE_JOB_PREFIX + meta.id, JSON.stringify(late))
    console.log(`[sessions] ${meta.id}: started with the repo's tools alone, not its job's yet (${late.why})`)
    this.holdNotice(meta.id, `${PLAIN_BLOCK_LEAD}${noJobWords('this computer', late.why)} ${NO_JOB_MEANWHILE}`)
    this.lateJobKept?.()
  }

  /** The job was confirmed (work/home/lateJob.ts): the thread is its project thread from here on, as one started now
   *  would be. Its harness starts afresh at its next turn, never mid-turn, and it is told ahead of its next message. */
  giveLateJob(sessionId: string, job: Pick<LinkFrom, 'host' | 'workspaceId'>): void {
    const late = this.lateJobOf(sessionId)
    const mark = this.store.getSession(sessionId)?.linkFrom
    const meta = late && mark && this.store.setLinkFrom(sessionId, { ...mark, ...job, projectSector: late.sector })
    if (!meta) return
    this.dropLateJob(sessionId)
    const kind = this.oneKindAt ? this.kindJobOf(meta, null) : null
    if (kind) this.store.markOneKind(sessionId, kind.id, null)
    if (this.handles.has(sessionId) || this.starting.has(sessionId)) this.kindReboot.add(sessionId)
    this.dropNotices(sessionId, (text) => text.startsWith(PLAIN_BLOCK_LEAD))
    // Its first message says it itself (`workPreambleOf`).
    if (this.store.hasUserText(sessionId)) this.holdNotice(sessionId, `${JOB_CAME}\n\n${linkPreambleHead({ projectFolder: meta.cwd, ...(this.plainFolderOf(sessionId) ? { inFolder: folderHead(repoFolderNow(meta.cwd, this.scopeFacts())) } : {}), job: linkedWorkspaceName(this.scopeFacts(), meta.linkFrom!, 'work'), starter: null, owner: this.store.getSetting(WORK_OWNER_NAME_SETTING) })}`)
    console.log(`[sessions] ${sessionId}: its job's tools came`)
    this.notifyMeta(meta)
  }

  /** What the thread that made this one waits for, where both are of one job. */
  private lateJobUp(meta: SessionMeta): LateJob | null {
    const up = [meta.parentId, meta.startedBy].map((id) => (id ? this.store.getSession(id) : null)).find((s) => !!s)
    return up?.linkFrom?.host === meta.linkFrom!.host && up.linkFrom.workspaceId === meta.linkFrom!.workspaceId ? this.lateJobOf(up.id) : null
  }

  /** What a start that fell back says to its starter, by the thread it made (`kindStartBlock`): read once. */
  private readonly kindNotes = new Map<string, string>()
  kindNoteOf(sessionId: string): string {
    const note = this.kindNotes.get(sessionId) ?? ''
    this.kindNotes.delete(sessionId)
    return note
  }

  /**
   * A plain repo thread carries its job (docs/agents/workspace-links.md "A plain thread carries its job"): his own
   * unfenced thread in a repo he linked to a job is recorded with that job (work/scope.ts `plainJobOf`), at its birth,
   * by the backfill and on arrival. The record is the host's alone and changes nothing of the thread's row: its scope,
   * mark and fence are as before. What reads it gives the thread its job's things (work/scope.ts `plainJobNow`). A record that stands is kept (the job the thread was born in); one
   * whose link he removed gives way to the repo's job now. Never a thread under a reviewer (it reads text that is
   * not his) or a master's sister (a side session, not a thread of his in the repo). Where the repo has several
   * jobs the record says so (`EVERY_JOB`), and each act of the thread names its job.
   */
  private recordPlainJob(meta: SessionMeta): boolean {
    if (!this.oneKindAt || this.store.sisterOf(meta.id)) return false
    const facts = this.scopeFacts()
    const recorded = this.store.jobOfSession(meta.id)
    if (recorded && recordStands(facts, meta, recorded)) return false
    const job = recordOf(this.plainJobFor(meta, facts))
    if (!job) return false
    this.store.markJobs([{ sessionId: meta.id, workspaceId: job }])
    return true
  }

  /**
   * What a plain thread is recorded with now. A thread another thread made (a helper by `parentId`, a thread it
   * started by `startedBy`: a planner's build, a master's lanes) follows that thread while both are plain threads of
   * one repo: its job, its `'every'` or its none, so a thread and what it makes never hold different records (once
   * he removes the link of his own thread from a job, none of them takes the repo's other job). Any other thread: the repo's pick (`plainJobOf`). `'reviewed'`: a reviewer or a
   * thread under one, however far up; never recorded. `memo` holds the answers of one pass.
   */
  private plainJobFor(meta: SessionMeta, facts: ScopeFacts, memo = new Map<string, PlainPick>(), hops = 0): PlainPick {
    const known = memo.get(meta.id)
    if (known !== undefined) return known
    const made = meta.parentId ?? meta.startedBy
    const parent = made && hops < 32 ? this.store.getSession(made) : null
    let pick: PlainPick
    if (meta.agentType === 'reviewer' || parent?.agentType === 'reviewer') pick = 'reviewed'
    else {
      const up = parent ? this.plainPickNow(parent, facts, memo, hops + 1) : null
      const repo = plainRepoOf(facts, meta)
      if (up === 'reviewed') pick = 'reviewed'
      else if (parent && repo && plainRepoOf(facts, parent)?.id === repo.id) pick = up
      else pick = plainJobOf(facts, meta)
    }
    memo.set(meta.id, pick)
    return pick
  }

  /** Asks the home of a plain repo thread's job where another computer keeps it (work/home/plainHere.ts): why the job's
   *  tools do not work here yet, or null. Nothing to ask for a thread that would never have them. */
  private async askPlainHome(meta: SessionMeta, far?: PlainFar): Promise<PlainBlock | null> {
    const facts = this.scopeFacts()
    const repo = this.plainJobHere && plainRepoOf(facts, meta)
    if (!repo || !(WORK_PROVIDERS as readonly string[]).includes(meta.provider) || isReviewSeat(meta.id) || isTrial(meta.id) || this.store.sisterOf(meta.id)) return null
    if (this.plainJobFor(meta, facts) === 'reviewed') return null
    return this.plainJobHere!(repo.id, far).catch(() => null)
  }

  /** The plain threads whose job's home could not be asked at their start or last spawn, and why. */
  private plainBlocks = new Map<string, PlainBlock>()
  plainBlockOf(sessionId: string): PlainBlock | null {
    return this.plainBlocks.get(sessionId) ?? null
  }
  /** Whether the thread was told it has no job's tools yet. Of several jobs, one that could not be asked is said by its name and takes nothing from the others. */
  private plainBlocked(sessionId: string): boolean {
    const block = this.plainBlocks.get(sessionId)
    return !!block && !block.some
  }

  /** The home answered for a repo's job: each thread there that was told its job's tools do not work yet has them, and
   *  reads what they are ahead of its next message (its first says so itself, `workPreambleOf`). */
  plainJobCame(repoId: string): void {
    for (const id of [...this.plainBlocks.keys()]) {
      const row = this.store.getSession(id)
      if (row && plainRepoOf(this.scopeFacts(), row)?.id === repoId) this.endPlainBlock(row)
    }
  }

  private endPlainBlock(meta: SessionMeta): void {
    const jobs = plainJobsOf(this.scopeFacts(), meta)
    // Of several jobs, each one it could not ask has to have come.
    const waits = this.plainBlocks.get(meta.id)?.sectors ?? []
    if (!jobs.length || waits.some((sector) => !jobs.some((job) => job.sector === sector)) || !this.plainBlocks.delete(meta.id)) return
    if (this.store.hasUserText(meta.id)) this.holdNotice(meta.id, `${JOB_CAME}\n\n${plainJobHead({ jobs: jobs.map((job) => job.name), owner: this.store.getSetting(WORK_OWNER_NAME_SETTING) })}`)
    else this.dropNotices(meta.id, (text) => text.startsWith(PLAIN_BLOCK_LEAD))
  }

  /** Keeps it, and tells the thread ahead of its next message, once. */
  private sayPlainBlock(id: string, block: PlainBlock | null): void {
    if (!block) return
    const told = this.plainBlocks.has(id)
    this.plainBlocks.set(id, block)
    if (told) return
    console.log(`[sessions] ${id}: started without its job's tools (${block.why})`)
    this.holdNotice(id, `${PLAIN_BLOCK_LEAD}${jobLaterWords(block.job, 'this computer', block.why)} ${NO_JOB_MEANWHILE}`)
  }

  /** At a spawn: the plain thread's jobs from their homes, recorded, and those this computer only stands in for. */
  private async plainJobsAtSpawn(meta: SessionMeta): Promise<WorkspaceMeta[]> {
    // One told that its job's home could not be asked has the home asked again, though this computer stands in for the job.
    const block = await this.askPlainHome(meta, this.plainBlocks.has(meta.id) ? { jobHome: null, again: true } : undefined)
    if (this.closed || !this.store.getSession(meta.id)) return []
    this.recordPlainJob(meta)
    this.sayPlainBlock(meta.id, block)
    const jobs = plainJobsOf(this.scopeFacts(), meta)
    // The job came: a start's own block (a home only its starter's computer could name, Work off here) ends with it alone.
    if (jobs.length && !block) this.endPlainBlock(meta)
    this.plainTold.set(meta.id, namesOf(jobs))
    return jobs.filter((job) => job.home)
  }

  /** What a thread is recorded with while that stands, else what it would be recorded with. */
  private plainPickNow(meta: SessionMeta, facts: ScopeFacts, memo: Map<string, PlainPick>, hops: number): PlainPick {
    const recorded = this.store.jobOfSession(meta.id)
    if (!recorded || !recordStands(facts, meta, recorded)) return this.plainJobFor(meta, facts, memo, hops)
    return recorded === EVERY_JOB ? 'every' : (facts.workspaces().find((w) => w.id === recorded) ?? null)
  }

  /**
   * The plain backfill: every plain thread of a repo with a job here takes its job where it has no record, or one
   * whose link he removed (asked of the link rows alone, so a boot before LifeOS connects reads no link as gone).
   * Run when Work mounts, after the kind's own backfill, and after a link changes (work/ctx.ts); a second run records
   * nothing. One read of the rows, the links and the workspaces, one write: his box holds some 22,000 such threads.
   * A thread is read in full only where it may take a record now. Not one whose record stands (one lookup), and not a
   * repo with no job this computer records (left out of the read). What a later run still reads and never records: a helper under a
   * reviewer, and his own thread from a job whose link he removed, with what it made.
   */
  backfillPlainJobs(): number {
    if (!this.oneKindAt) return 0
    const facts = factsOnce(this.scopeFacts())
    // per repo that has a job for a thread with no mark: the jobs a record there may name and stand (`standingJobsOf`,
    // the same test a birth asks)
    const repos = new Map<string, Map<string, WorkspaceMeta>>()
    for (const w of facts.workspaces()) {
      if (workspaceKindOf(w) === 'work') continue
      if (repoJobOf(facts, w)) repos.set(w.id, standingJobsOf(facts, w))
    }
    const threads = this.store.plainThreads([...repos.keys()])
    const stands = (t: (typeof threads)[number]): boolean => t.job === EVERY_JOB || (!!t.job && !!repos.get(t.workspaceId)?.has(t.job))
    const memo = new Map<string, PlainPick>()
    const rows: { sessionId: string; workspaceId: string }[] = []
    for (const t of threads) {
      if (stands(t)) continue
      const meta = this.store.getSession(t.id)
      const job = meta ? recordOf(this.plainJobFor(meta, facts, memo)) : null
      if (job && job !== t.job) rows.push({ sessionId: t.id, workspaceId: job })
    }
    this.store.markJobs(rows)
    return rows.length
  }

  /** The names of the jobs each live plain repo thread's harness was given at its spawn, or null for none (`plainRearm`):
   *  written where every harness is spawned, whichever driver builds it, beside `spawnedWith`. */
  private plainTold = new Map<string, string | null>()

  /** The names of the jobs whose things a plain repo thread has now (work/scope.ts `plainJobsOf`), or null. */
  private plainNameOf(row: SessionMeta | null | undefined): string | null {
    return row && sessionScopeOf(row) !== 'work' ? namesOf(plainJobsOf(this.scopeFacts(), row)) : null
  }

  /**
   * A link changed here: what a plain repo thread's harness took at its spawn (the job's tool list, the rule in its
   * prompt) may no longer be what it has. Only a live harness whose answer moved (a job where it had none, none
   * where it had one, another job) is put down at its next turn start, never mid-turn (`kindReboot`): a link made
   * for one repo leaves the threads of every other repo, and what they watch in the background, alone. The tools
   * themselves are read at every call, so a removed link is no tool at once; this brings the list and the prompt
   * in line.
   */
  plainRearm(): void {
    const live = new Set([...this.handles.keys(), ...this.starting.keys()])
    for (const id of [...this.plainTold.keys()]) if (!live.has(id)) this.plainTold.delete(id)
    for (const id of live) {
      const row = this.store.getSession(id)
      if (!row || sessionScopeOf(row) === 'work' || fencedSession(row)) continue
      const now = this.plainNameOf(row)
      if ((this.plainTold.get(id) ?? null) !== now) this.kindReboot.add(id)
      this.plainTold.set(id, now)
    }
  }

  /** What is recorded for a plain repo thread (a job's id here, or `EVERY_JOB`), for `scopeFactsOf` and so for
   *  `plainJobsOf` wherever it is asked. His "Keep work and code apart" is asked per job, each time (`ScopeFacts.given`). */
  carriedJobId(sessionId: string): string | null {
    // Never a review seat or a model-test attempt: they keep their short lists, whatever a backfill recorded.
    if (isReviewSeat(sessionId) || isTrial(sessionId) || this.store.sisterOf(sessionId)) return null
    const job = this.store.jobOfSession(sessionId)
    if (!job || !this.oneKindNow) return null
    // Nor with Work off, nor on a harness Work offers no tools (Cursor, Grok and the rest): such a thread has none of
    // the job's things, so it must not be told it has (its first message, the rule in its prompt), nor carry the job.
    if (!workEnabled(this.store)) return null
    const provider = this.store.getSession(sessionId)?.provider
    return provider && (WORK_PROVIDERS as readonly string[]).includes(provider) ? job : null
  }

  /** His switch for a job moved (his press at its home, or a stand-in hearing a new word): what a live harness of its
   *  threads took at spawn follows at its next turn start, never mid-turn (`kindReboot`, read with `pendingReboot`). */
  kindChanged(jobId: string): void {
    for (const id of new Set([...this.handles.keys(), ...this.starting.keys()])) {
      const meta = this.store.oneKindJobOf(id) === jobId ? this.store.getSession(id) : null
      if (meta) this.kindRearm(meta)
    }
    // His own plain threads took the job's tool list and its rule at their spawn, or none while he kept the job
    // apart: each whose answer moved starts afresh at its next turn, and no other (`plainRearm`).
    this.plainRearm()
  }

  /** Only a Claude project thread took anything of the kind at its spawn (its repo's files on the system prompt): it
   *  alone is put down at its next turn start. Every other thread's kind is read by the host at the call. */
  private kindRearm(meta: SessionMeta): void {
    if (meta.provider === 'claude' && projectThread(meta) && (this.handles.has(meta.id) || this.starting.has(meta.id))) this.kindReboot.add(meta.id)
  }

  /** When a root's repo files were last asked for and the remote gave no answer: asked again no sooner than this. */
  private kindTextTried = new Map<string, number>()

  /**
   * Before a spawn: a project thread of the kind whose tree's root never had its repo's instruction files read (the
   * backfill stamps without them, and so does a birth while his switch was off) reads them now, once, from the remote's
   * commit (work/oneKind.ts `repoInstructionsAt`), and keeps them with the root's stamp. A remote that gives no answer
   * is asked again at a later spawn, no sooner than `KIND_TEXT_RETRY_MS`.
   */
  private async kindTextDue(meta: SessionMeta): Promise<void> {
    // Only Claude's spawn carries them (drivers/claude.ts `withRepoInstructions`): no other harness waits on a remote.
    if (meta.provider !== 'claude' || !projectThread(meta) || !this.kindLive(meta.id)) return
    const root = meta.parentId ? this.store.getSession(this.rootSessionOf(meta.id)) : meta
    if (!root || !projectThread(root) || !this.store.oneKindTextDue(root.id)) return
    const tried = this.kindTextTried.get(root.id)
    if (tried !== undefined && Date.now() - tried < KIND_TEXT_RETRY_MS) return
    const project = root.projectId ? this.store.getProject(root.projectId) : null
    const text = await repoInstructionsAt(root.cwd, project?.branch ?? null)
    // No answer from the remote keeps nothing: a later spawn asks again, so one bad moment never costs the files for good.
    if (text === null) this.kindTextTried.set(root.id, Date.now())
    else {
      this.kindTextTried.delete(root.id)
      this.store.setOneKindInstructions(root.id, text)
    }
  }

  private scopeFacts(): ScopeFacts {
    return {
      workspaces: () => this.store.listWorkspaces(),
      project: (id) => this.store.getProject(id),
      session: (id) => this.store.getSession(id),
      oneKind: (id) => this.kindLive(id),
      carried: (id) => this.carriedJobId(id),
      given: (id) => !!this.oneKindNow?.(id)
    }
  }

  /** Where a Work Chat runs: the app's own folder, made on first use. */
  private workChatsFolder(): string {
    const dir = join(workFoldersRoot(this.store), WORK_CHATS_FOLDER)
    mkdirSync(dir, { recursive: true })
    return dir
  }

  /** Work threads a Work thread on another host started, since this boot: their first message reads as a child's. */
  private farWorkStarted = new Set<string>()

  private hisTextListeners = new Set<(sessionId: string, row: HisText) => void>()
  /**
   * A message the host stamped as his own (`writtenByOwner`: his window, or a paired key of his that may approve)
   * was put on a thread's record. `midTurn`: a turn of the thread was already at work when it landed. `mark`: the
   * send's own mark, when it carried one (`SendArgs.goMark`).
   */
  onHisText(listener: (sessionId: string, row: HisText) => void): () => void {
    this.hisTextListeners.add(listener)
    return () => this.hisTextListeners.delete(listener)
  }

  private aboutListeners = new Set<(session: SessionMeta, about: ContextChip) => void>()
  /** A thread was created with an `about` chip (Work links it in LifeOS). */
  onAbout(listener: (session: SessionMeta, about: ContextChip) => void): () => void {
    this.aboutListeners.add(listener)
    return () => this.aboutListeners.delete(listener)
  }

  /** A thread and its first message as one step: the message is the
   *  thread's first row, on disk with the meta, or the thread is removed
   *  (`session-removed`) and the error is the caller's. Every start path
   *  that has a first message comes here, never create-then-send, so no
   *  host lists a titled thread with no rows. After the row is stored the
   *  send behaves as any first send: a boot failure leaves the row, an
   *  error row and the message at the front of the queue. A build's plan
   *  handoff (link, handoff row, archive) waits for that row too. */
  async startWith(raw: CreateSessionInput, text: string, opts: StartWithOpts = {}): Promise<SessionMeta> {
    if (this.closed) throw new BootStopped()
    const { routineRunId, farWork, farStarter, projectPress, ceiling, before, linkFrom, plainFar, lateJob, kept, trial, cwd, ...sendOpts } = opts
    // The promise holds across a restart: the thread is owed its brief from its row's write until the brief is stored
    // (`create`'s `owesBrief`), so a host that exits in between removes it at its next boot (`dropUnbriefed`) rather
    // than keep an empty thread a batch waits on.
    const created = await this.create(raw, { handoff: false, routineRunId, farWork, farStarter, projectPress, writer: sendOpts.by, ceiling, eager: !before, owesBrief: !kept, ...(linkFrom ? { linkFrom } : {}), ...(plainFar ? { plainFar } : {}), ...(lateJob ? { lateJob } : {}), ...(cwd ? { cwd } : {}), ...(trial ? { trial: trial.attemptId, trialFenced: trial.fenced !== false, cwd: trial.cwd } : {}) })
    if (this.closed) throw new BootStopped()
    if (before) {
      try {
        await before(created)
      } catch (err) {
        // A folded step that fails keeps the thread for him to retry (no brief is coming from this start): it is owed
        // none, so a restart does not delete what this call kept.
        if (!this.closed && this.store.getSession(created.id)) this.oweBrief(created.id, false)
        throw err
      }
    }
    if (this.closed) throw new BootStopped()
    let stored = false
    try {
      await this.send(created.id, text, {
        ...sendOpts,
        ...(kept ? { ...(kept.gate ? { gate: kept.gate } : {}), owed: true as const } : {}),
        onStored: () => {
          this.oweBrief(created.id, false)
          kept?.stored()
          if (this.closed) return
          stored = true
          linkPlanHandoff(this.planFlow(), this.store.getSession(created.id) ?? created)
        }
      })
    } catch (err) {
      if (!this.closed && !stored && this.store.getSession(created.id)) await this.delete(created.id).catch(() => {})
      if (!this.closed && !this.store.getSession(created.id)) this.oweBrief(created.id, false)
      throw err
    }
    if (this.closed) throw new BootStopped()
    return this.get(created.id) ?? created
  }

  /** A kept far start's owed brief (`SendArgs.owed`) is owed no more: its driver has it, or this process gave it up. */
  private dropKeptOwed(sessionId: string, text: string): void {
    const owed = this.store.owedStart(sessionId)
    if (owed?.kind === 'brief' && owed.state === 'picked' && owed.input.text === text) this.store.putOwedStart(sessionId, null)
  }

  /** The threads `startWith` made whose first message is not on disk yet, kept across a restart. */
  private oweBrief(sessionId: string, owed: boolean): void {
    const list = this.owedBriefs().filter((id) => id !== sessionId)
    if (owed) list.push(sessionId)
    this.store.setSetting(OWED_BRIEFS, list.length ? JSON.stringify(list.slice(-500)) : null)
  }

  private owedBriefs(): string[] {
    try {
      const v = JSON.parse(this.store.getSetting(OWED_BRIEFS) ?? '[]') as unknown
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  /** At boot: a thread made with its first message whose message never reached disk (the host exited in between) is
   *  removed, as `startWith` removes one whose send failed; its owner's next read drops it as any deleted thread. */
  private dropUnbriefed(): void {
    for (const id of this.owedBriefs()) {
      // A prototype's build whose brief Looks keeps to send at boot (`finishBuilds`): that brief is on its way, so the
      // thread is left to it, and owed nothing here.
      if (this.store.getSetting(`${PENDING_BUILD}${id}`) !== null) this.oweBrief(id, false)
      // Owed until its row is gone: a boot cut again while the delete stops its tree leaves it for the next boot.
      else if (this.store.getSession(id) && !this.store.hasUserText(id))
        void this.delete(id).then(
          () => {
            if (!this.closed && !this.store.getSession(id)) this.oweBrief(id, false)
          },
          () => {}
        )
      // Its brief is on disk, or its row is gone already: owed nothing.
      else this.oweBrief(id, false)
    }
  }

  /** `session.create`: with a first message, the one-step start. `by` is who sent it: the owner's own first message counts as his words (`ownerSaid`).
   *  `before` runs between the create and the message (a window's folded steps); with no message, after the create. */
  async createSession(
    raw: CreateSessionInput,
    by?: UserTextBy,
    limits: { ceiling?: SessionMeta['permission']; before?: (created: SessionMeta) => Promise<void> } = {}
  ): Promise<SessionMeta> {
    const { firstMessage, attachments, items: _items, mailAdopt: _mailAdopt, bridge: _bridge, tune: _tune, send: _send, ...spec } = raw
    const { before, ceiling } = limits
    if (firstMessage && _send) throw new Error('session.create: a first message rides `firstMessage` or `send`, not both')
    if (firstMessage) return this.startWith(spec, firstMessage, { ...(by ? { by } : {}), ceiling, before, ...(attachments?.length ? { attachments } : {}) })
    // A draft whose first message rides the steps (`send`) is owed it from its row's write, as a `startWith` thread is:
    // a host that exits during the steps removes the empty thread at its next boot. Once the steps ran (the message
    // stored, or a step's reported failure that keeps the draft for his retry) nothing is owed.
    const created = await this.create(spec, { ceiling, eager: !before, ...(by && writtenByOwner(by) ? { hisPick: true as const } : {}), ...(_send ? { owesBrief: true } : {}) })
    if (!before) return created
    try {
      await before(created)
    } finally {
      if (_send && !this.closed) this.oweBrief(created.id, false)
    }
    const after = this.get(created.id) ?? created
    // A folded `send` that stored its row owns the boot (admitted or queued as any send); else the create's own eager boot, after the steps.
    if (!this.store.hasUserText(created.id) && this.scheduler.admit(after, { first: true, optIn: this.wantsQueue(after) }) === 'start') void this.handleFor(after.id).catch(() => {})
    return after
  }

  /** `sisterOf`: the row is that master's sister (sister/open.ts), tied before anything hears of it. Only the host sets it. */
  async create(raw: CreateSessionInput, internal: { handoff?: boolean; routineRunId?: string; farWork?: boolean; farStarter?: SessionMeta['farStarter']; projectPress?: true; writer?: UserTextBy; ceiling?: SessionMeta['permission']; eager?: boolean; linkFrom?: LinkFrom; cwd?: string; owesBrief?: boolean; sisterOf?: string; hisPick?: true; trial?: string; trialFenced?: boolean; plainFar?: PlainFar; lateJob?: LateJob } = {}): Promise<SessionMeta> {
    if (raw.id && this.store.getSession(raw.id)) throw new Error(`session id already taken: ${raw.id}`)
    // "New master from this…": pinned, in the old project or the next folder, with the old rules (masterSuccessor.ts).
    const successor = raw.successor ? await successorCreate(this.successorDeps(), SuccessorPickSchema.parse(raw.successor), raw) : null
    const params = CreateSessionParams.parse(successor ? successor.raw : raw)
    const now = Date.now()
    if (params.id && this.store.getSession(params.id)) throw new Error(`session id already taken: ${params.id}`)
    if (params.master && params.parentId) throw new Error('only a root thread can be a master')
    // A successor takes the old master's place, never a seat in the starter's batch (masterSuccessor.ts).
    const membership = batchMembershipOf(successor || !params.startedBy ? null : this.store.getSession(params.startedBy))
    const id = params.id ?? nanoid(12)
    const project = params.projectId ? this.store.getProject(params.projectId) : null
    const parent = [params.parentId, params.startedBy].map(key => key ? this.store.getSession(key) : null)
      .find(row => row && projectThread(row))
    // Work opening a project made in a repo takes the same checked start as an explicit pick.
    if (project?.lifeosProjectId && params.scope === 'work' && !params.fromJob && !params.parentId && !params.startedBy)
      params.fromJob = this.workspaceProject?.(project)?.fromJob
    const requestedJob = params.scope === 'work' && params.fromJob && !params.parentId && !params.startedBy ? params.fromJob : null
    const source = requestedJob ?? (internal.linkFrom?.projectSector ? internal.linkFrom : parent?.linkFrom)
    const named = project?.workspaceId ?? params.workspaceId
    const intoWork = this.store.listWorkspaces().some(w => w.id === named && w.kind === 'work')
    const intoJob = parent && intoWork
    const repoId = intoJob || (params.parentId && !named)
      ? (parent?.projectId ? this.store.getProject(parent.projectId)?.workspaceId : parent?.workspaceId)
      : named
    // The same confirmation for a thread whose mark names a job of another host: this host holds no row of that job to
    // compare until its home answers.
    const starter = !parent && intoWork && !params.parentId && params.startedBy ? this.store.getSession(params.startedBy) : null
    const strayMark = starter && marked(starter) && starter.linkFrom!.host !== hostOf(this.scopeFacts()) ? starter : null
    const strayRepo = strayMark && workspaceOfSession(this.scopeFacts(), strayMark)?.id
    const site = this.projectSites && source && repoId && (!params.projectId || project)
      ? await this.projectSites.birth(source, repoId)
      : this.projectSites && strayMark && strayRepo ? await this.projectSites.birth(strayMark.linkFrom!, strayRepo) : null
    // A start from one repo of the job into another stands on both links: the starter's, confirmed the same way, too.
    const parentRepo = parent && workspaceOfSession(this.scopeFacts(), parent)?.id
    const parentSite = site && parentRepo && parentRepo !== repoId && source === parent?.linkFrom
      ? await this.projectSites!.birth(source!, parentRepo).catch((err: unknown) => { throw err instanceof JobNotReady ? err : new WorkRefused(LOST_JOB) }) : null
    if (site && requestedJob) {
      params.fromJob = site.from
      if (!project) params.workspaceId = site.code.id
    }
    // One-off chats: a workspace chat runs at the workspace root, a fully
    // loose chat in the home directory.
    let workspace =
      !project && params.workspaceId
        ? this.store.listWorkspaces().find((w) => w.id === params.workspaceId)
        : null
    if (!project && params.workspaceId && !workspace) {
      throw new Error(`unknown workspace: ${params.workspaceId}`)
    }
    // Only a create that left the workspace unsaid takes its folder's: an
    // explicit null is a chat outside every workspace, whatever its cwd.
    if (!project && params.workspaceId === undefined && params.cwd) {
      workspace = this.store.listWorkspaces().find((w) => w.path === params.cwd) ?? null
    }
    // Work (work/scope.ts): the scope is stamped here, once. A thread of a
    // Work workspace, a Work Chat, and any thread a Work thread spawns or
    // starts is a Work thread; a create Work cannot honour is refused, never
    // made as a code thread. A code create gets null and goes on as before.
    const facts = this.scopeFacts()
    if (site) {
      facts.host = site.from.host
      const confirmed = [...site.links, ...(parentSite?.links ?? [])]
      facts.links = () => confirmed
    }
    // A start from a thread of the kind reads his switch afresh first: turned off, the start is the older marked thread.
    // So is one whose job this computer cannot answer for now (`kindStartBlock`): the kind refuses no start the older
    // kind made. Only this create reads the kind as off; the starter stays what it is.
    const kindBlock = params.startedBy && !params.parentId && (await this.kindLiveNow(params.startedBy)) ? await this.kindStartBlock(params.startedBy, project ?? null, workspace ?? null) : null
    if (kindBlock !== null) facts.oneKind = () => false
    // An older marked thread whose mark names this computer's stand-in of a job: a stand-in keeps no links, so what it
    // starts, spawns or builds here is stamped inside its home's own answer (work/home/calls.ts `withJobLinks`), unless
    // the caller already holds one. A home that cannot answer says so; it never reads as an unlinked repo.
    const older = site ? null : [params.parentId, params.startedBy].map((key) => (key ? this.store.getSession(key) : null)).find((s) => marked(s) && !projectThread(s!)) ?? null
    const olderJob = older?.linkFrom!.host === hostOf(facts) ? this.store.listWorkspaces().find((w) => w.id === older!.linkFrom!.workspaceId && !!w.home) : undefined
    const olderRepo = older && workspaceOfSession(facts, older)
    const askHome = olderJob && olderRepo && !workspacesLinked(facts, sideOf(facts, olderJob), sideOf(facts, olderRepo)) ? olderJob : null
    const stampNow = (): ReturnType<typeof stampScope> => stampScope(facts, {
      // A mark another host sends names the job by its home; confirmed (`site`), it is this host's own row of the job.
      inherited: site && internal.linkFrom?.projectSector ? { ...internal.linkFrom, ...site.from } : internal.linkFrom,
      asked: { scope: params.scope, parentId: params.parentId, startedBy: params.startedBy, threadType: params.threadType, workspaceId: params.workspaceId, fromJob: params.fromJob ?? null },
      project: project ?? null,
      workspace: workspace ?? null,
      enabled: workEnabled(this.store),
      ...(strayMark && site ? { starterJob: site.from.workspaceId } : {})
    })
    const stamped = askHome && this.withJobLinks ? await this.withJobLinks(askHome, stampNow) : stampNow()
    const stamp = stamped?.scope === 'work' ? stamped : null
    // A marked thread's own start in a code workspace, for a job of another host: this host's rows are a copy that can
    // lag his unlink, so the link is confirmed with the job's host first, and refused when it cannot be (Sol R3-S2).
    if (stamped?.scope === 'code' && stamped.linkFrom?.by === 'thread' && !params.parentId && stamped.linkFrom.host !== hostOf(facts)) {
      const named = project ? this.store.listWorkspaces().find((w) => w.id === project.workspaceId) : workspace
      if (named) {
        const from = stamped.linkFrom
        // Named before the pull, which may take this host's copy of the row away.
        const job = linkedWorkspaceName(facts, from, 'work')
        const found = await checkLinked(facts, { host: from.host, workspaceId: from.workspaceId }, sideOf(facts, named), from.host, this.linkPull, {}, { confirm: true })
        if (found === 'unasked') throw new WorkRefused(unaskedWords(named.name, job, this.linkHostName(from.host)))
        if (found === 'not-linked') throw new WorkRefused(notLinkedWords(named.name, job))
        // The starter's own repo, by the rows the job's host just sent (links/index.ts `copiesFor` keeps the whole job).
        const starter = params.startedBy ? this.store.getSession(params.startedBy) : null
        const own = starter && marked(starter) ? workspaceOfSession(facts, starter) : null
        if (own && !workspacesLinked(facts, { host: from.host, workspaceId: from.workspaceId }, sideOf(facts, own))) throw new WorkRefused(LOST_JOB)
      }
    }
    // A Work build's plan is one its own Work home wrote, or it has none (work/scope.ts `workPlanRefusal`).
    if (stamp && params.planPath && !params.parentId && !['planning', 'project-plan', 'research'].includes(params.threadType ?? '')) {
      const refused = workPlanRefusal(this.scopeFacts(), this.everyRow(), stamp.workspace, params.planPath)
      if (refused) throw new WorkRefused(refused)
    }
    // The other side of a workspace link the thread came across, stamped once (docs/agents/workspace-links.md).
    const linkFrom = stamped?.linkFrom ?? internal.linkFrom
    // A Work thread with no project carries its workspace on its own row, its parent's when one made it.
    if (stamp && !project) workspace = stamp.workspace
    // A Work thread runs in its project, in the folder its Work parent gave it, in its workspace, or in Work Chats' own folder: never in a folder a client names.
    let cwd =
      project?.cwd ??
      (stamp ? (stamp.from && params.cwd ? params.cwd : (workspace?.path ?? this.workChatsFolder())) : (workspace?.path ?? params.cwd ?? homedir()))
    // A marked root thread runs in its own git worktree, never the shared checkout: a CLAUDE.md, .mcp.json or
    // .claude/settings it writes reaches no thread of his: its own merge_branch lands none of them (links/rule.ts
    // harnessConfigFiles), so those wait for him (docs/agents/workspace-links.md). With no project it is cut from the
    // workspace checkout's default branch, so its reports and plan stay out of his shared folder too.
    // So does a subagent whose parent runs on another computer: it has no parent's checkout here to share.
    if (!stamp && linkFrom?.by === 'thread' && (!params.parentId || !this.store.getSession(params.parentId))) {
      // The branch it lands is this one alone (work/links/rule.ts `linkBranch`: `tc/link-<id>`).
      const base = project?.cwd ?? workspace?.path
      const own = base ? await jobWorktree(base, project?.branch ?? null, `link-${id}`, params.worktree) : null
      if (!own) {
        // The place he picked, never the row under it: a repo is one project (docs/agents/one-docket.md).
        const place = workspace ?? this.store.listWorkspaces().find((w) => w.id === project?.workspaceId) ?? null
        const name = place?.name ?? project?.name ?? 'its folder'
        // A folder that is no checkout has nothing to cut a worktree from: the thread runs in it, as a plain thread
        // does. Not in a job that keeps its own rules: there a landing is what guards his instruction files.
        const strict = [linkFrom.projectSector ?? null, ...(place ? linkedSectors(linksOf(facts), sideOf(facts, place)) : [])].some((s) => !!s && ONE_KIND_WITHHELD.includes(s))
        if (!base || strict || !(await plainFolder(base)))
          throw new WorkRefused(`refused: a job's thread runs in its own git worktree, and ${name} has no branch here to cut one from; nothing was started.`)
        if (params.worktree) throw new Error(`${NO_WORKTREE}: ${name} is not a git checkout`)
        this.store.setSetting(IN_PLAIN_FOLDER + id, '1')
      }
      cwd = own ?? base!
    }
    // A worktree of the thread's own that is no job's: the checkout is made here and no project row with it
    // (docs/agents/one-docket.md "A thread's own worktree").
    else if (!stamp && params.worktree && !internal.cwd && !(params.parentId && this.store.getSession(params.parentId))) {
      const repo = workspace ?? this.store.listWorkspaces().find((w) => w.id === project?.workspaceId)
      if (!repo) throw new Error(`${NO_WORKTREE}: the thread names no repo`)
      const made = await this.ownWorktree(repo, params.worktree)
      cwd = made.cwd
      this.store.setSetting(OWN_WORKTREE + id, JSON.stringify({ name: params.worktree.name, branch: made.branch }))
    }
    // The project row names the shared checkout. A child stays in its parent's private tree.
    const parentHere = params.parentId ? this.store.getSession(params.parentId) : null
    if (parentHere && projectThread({ linkFrom })) {
      const parent = parentHere
      if ((parent.projectId ?? null) !== (params.projectId ?? null)) throw new WorkRefused('A project child stays in its parent’s repo.')
      cwd = parent.cwd
      if (!project) workspace = this.store.listWorkspaces().find(w => w.id === parent.workspaceId)
    }
    // A code thread the host itself runs in a checkout of its own, whatever its project's folder: a merge's reviewer
    // reads the commit under review there (mergeReview.ts), never the project's shared checkout. The host's word
    // alone: a create from a client or a tool names no folder for a project's thread (`params.cwd`, above).
    if (internal.cwd && (!stamp || (params.agentType === 'reviewer' && params.parentId && this.store.getSession(params.parentId)?.openedRepo)))
      cwd = internal.cwd
    const reportsRoot = this.reportsRootFor({
      projectId: params.projectId,
      workspaceId: workspace?.id ?? null,
      cwd,
      ...(stamp ? { scope: 'work' as const } : {}),
      ...(linkFrom ? { linkFrom } : {})
    })
    // Fields the caller left open come from the thread defaults
    // (workspace override → global → built-in). A window's draft leaves them
    // all open unless he picked (renderer commands.ts `modelParams`), and so
    // does a Work thread the host starts unless its caller names a model.
    const d = this.resolveThreadDefaults(project?.workspaceId ?? workspace?.id ?? null)
    // A research thread runs on claude whatever the default provider: it has
    // both a search and a fetch tool (renderer lib/tcserver/defaults.ts `draftFromDefaults`).
    const seed = params.threadType === 'research' && d.provider !== 'claude' ? { provider: 'claude' as const, model: '' } : d
    // A model id names its harness: a session asked to run another
    // provider's model routes to that provider instead of erroring.
    const requested = params.provider ?? seed.provider
    const { provider, model } = resolveModel(
      requested,
      params.model ?? (seed.model || CATALOG[requested].defaultModel)
    )
    // A Work thread runs only on a harness the fence was proven for.
    const unfenced = stamp || linkFrom?.by === 'thread' ? workProviderRefusal(provider) : null
    if (unfenced) throw new WorkRefused(unfenced)
    // His own settings stand as he set them: his create, a review's effort (`hisPick`), a routine's model (`routineRunId`),
    // a master's sister at the model he picked for her (`sisterOf`).
    const floored = this.floorHeld(provider, model, clampReasoning(provider, model, params.reasoning ?? d.reasoning), internal.hisPick || internal.routineRunId || internal.sisterOf ? { kind: 'owner' } : internal.writer)
    const meta: SessionMeta = {
      id,
      parentId: params.parentId,
      projectId: params.projectId,
      workspaceId: workspace?.id ?? null,
      threadType: params.threadType,
      // Planning threads own a plan file, research threads a report file;
      // seeded threads point at their source.
      planPath:
        params.threadType === 'planning'
          ? planPathFor(cwd, id)
          : params.threadType === 'project-plan'
            ? // One plan a project or a workspace; a thread outside both keeps its own (shared/projectPlan.ts).
              project || workspace
              ? projectPlanPathFor(cwd)
              : ownProjectPlanPathFor(cwd, id)
            : params.threadType === 'research'
              ? reportPathFor(reportsRoot, id)
              : (params.planPath ?? null),
      provider,
      model,
      // An effort the model it resolved to serves (another provider's model may not take his default's), held to his
      // playbook's lowest effort unless he picked it himself (`floorHeld` below).
      reasoning: floored.reasoning as Reasoning,
      // Orchestration threads ARE orchestrator sessions (MCP toolset attaches).
      agentType: params.threadType === 'orchestration' ? 'orchestrator' : params.agentType,
      title:
        params.title ??
        (params.threadType
          ? THREAD_TITLES[params.threadType]
          : `${provider} · ${params.agentType}`),
      cwd,
      // The harness boots lazily on first send; a new session is simply
      // ready for input.
      status: 'idle',
      archived: false,
      pinned: false,
      permission: newThreadPermission({ asked: params.permission, defaults: d, ceiling: internal.ceiling }),
      fast: false,
      ultrafast: false,
      // The 1M window only on a model that offers it; one the catalog does not know keeps what was asked, as its effort does.
      context1m: !!params.context1m && keepsWiderWindow(provider, model),
      account: null,
      busySince: null,
      pausedAt: null,
      frozenActiveElapsed: null,
      threadRules: params.threadRules ?? null,
      nativeId: null,
      planCompletedAt: null,
      implementationId: null,
      planThreadId: null,
      startedBy: params.startedBy ?? null,
      // The batch follows the starter (orchestration.ts batchMembershipOf):
      // a thread a master starts, or one a batch thread starts (a plan's
      // build), carries the master's id unless the caller said otherwise.
      masterId: params.masterId ?? ('masterId' in membership ? membership.masterId : null),
      after: params.after ?? null,
      // Pinned before the eager boot, so the first spawn is a master's.
      ...(params.master ? { isMaster: true } : {}),
      // Absent on a code thread, so its row and meta are what they were.
      ...(stamp ? { scope: 'work' as const, ...(internal.routineRunId ? { routineRunId: internal.routineRunId } : {}) } : {}),
      ...(linkFrom ? { linkFrom } : {}),
      ...(stamp && internal.farWork && internal.farStarter ? { farStarter: internal.farStarter } : {}),
      createdAt: now,
      updatedAt: now
    }
    if (projectThread(meta)) await this.projectSites?.confirm(meta)
    // His own thread in a repo whose job another computer keeps: that home is asked before the row is written.
    const plainBlock = internal.sisterOf || internal.trial ? null : await this.askPlainHome(meta, internal.plainFar)
    if (stamp?.workspace?.home) {
      if (!this.checkStandIn) throw new WorkRefused('Work could not check this job.')
      await this.checkStandIn(stamp.workspace)
    }
    // A far Work start is its host's to place in a batch, unless the master is here: then this host's rule decides,
    // before the first send (a Work thread joins only its own job's batch, work/scope.ts batchMayHold).
    if (meta.masterId && !meta.parentId && !(internal.farWork && stamp && !this.store.getSession(meta.masterId))) this.assertBatchScope(meta, meta.masterId, !!internal.linkFrom)
    if (internal.farWork && stamp) this.farWorkStarted.add(id)
    // Check again after the async parts of create, immediately before insert.
    // A writer may have opened a repo or received a protected message meanwhile.
    const planner = meta.planPath && (meta.threadType === 'implementation' || meta.threadType === 'orchestration')
      ? plannerOf(this.everyRow(), meta, x => this.workspaceIdOf(x)) : null
    const writer = internal.writer?.kind === 'thread' ? internal.writer : null
    const sources = writer?.environmentId || internal.farWork ? [] : [writer?.sessionId, meta.parentId, meta.startedBy]
    if (internal.projectPress || [...sources, planner?.id].some(key => key && this.store.getSession(key) && this.writerNeedsPress(key))) meta.projectPress = true
    // One kind of thread (work/oneKind.ts): its job is stamped once, before the insert, and kept with the row; whether
    // it is the kind follows his switch as it is now (`kindLive`).
    const kindJob = await this.oneKindJob(meta, stamp?.workspace ?? null)
    // A root project thread of the kind keeps its repo's instruction files as the remote's commit holds them; a subagent
    // reads its root's (`setOneKindSource`), so the text is stored once. Not read while his switch is off (`kindTextDue`).
    // Only Claude reads them from here (drivers/claude.ts `withRepoInstructions`): no other harness waits on the remote.
    const kindText = kindJob?.on && !meta.parentId && projectThread(meta) && meta.provider === 'claude' ? await repoInstructionsAt(meta.cwd, project?.branch ?? null) : null
    // A model-test attempt, and any thread under one (modelTests/fence.ts): marked before its row exists, so no
    // list, push or notice ever carries it. Never a Work thread or a batch's. A thread under an attempt takes its
    // attempt's fence; a fenced one runs only on a harness the fence is proven on.
    // The thread a plan of an attempt's names as its planner takes the mark too, by whatever way it was made.
    const trial = internal.trial ? { attemptId: internal.trial, fenced: internal.trialFenced !== false } : (trialMarkOf(params.parentId) ?? trialMarkOf(params.startedBy) ?? trialMarkOf(planner?.id))
    if (trial) {
      const refused = trialProviderRefusal(meta.provider, trial.fenced) ?? (stamp || linkFrom ? "refused: a model-test attempt is never a job's thread or a linked one" : null) ?? (meta.isMaster || meta.masterId ? 'refused: a model-test attempt joins no batch' : null)
      if (refused) throw new Error(refused)
      markTrial(id, trial.attemptId, trial.fenced)
    }
    this.store.insertSession(meta)
    if (kindJob) this.store.markOneKind(id, kindJob.id, kindText)
    // A plain thread in a repo he linked to a job carries that job, however it was started (`recordPlainJob`); never
    // a master's sister (her tie is written below, so asked here). A fault here never costs the thread.
    try {
      if (!internal.sisterOf) this.recordPlainJob(meta)
    } catch (err) {
      console.error(`[sessions] ${id}: its job could not be recorded: ${err instanceof Error ? err.message : String(err)}`)
    }
    this.sayPlainBlock(id, plainBlock)
    if (plainBlock && !internal.plainFar) this.kindNotes.set(id, jobLaterWords(plainBlock.job, 'this computer', plainBlock.why))
    // A start that fell back to the older marked thread is said, not silent: its starter's answer carries one line
    // (`kindNoteOf`), and the job is asked for until it answers. What such a thread starts or spawns meanwhile waits with it.
    if (marked(meta) && !projectThread(meta) && meta.agentType !== 'reviewer') {
      const late = internal.lateJob ?? kindBlock ?? this.lateJobUp(meta)
      if (late) this.keepLateJob(meta, late)
      if (kindBlock) this.kindNotes.set(id, noJobWords('this computer', kindBlock.why))
    }
    // Asked at birth and the remote gave no answer: its first spawn does not ask a second time at once.
    if (kindJob?.on && kindText === null && !meta.parentId && projectThread(meta) && meta.provider === 'claude') this.kindTextTried.set(id, Date.now())
    if (internal.sisterOf) this.store.setSisterOf(id, internal.sisterOf)
    // A start his lowest effort raised: the thread hears it ahead of its first message, and its starter reads `floorNoteOf`.
    if (floored.note) {
      this.floorNotes.set(id, floored.note)
      this.holdNotice(id, `Your effort was ${floored.note}.`)
    }
    if (params.quietAway) this.store.setSetting(QUIET_AWAY_PREFIX + id, '1')
    // Made with its first message (`startWith`): owed it from the row's write, so a host that exits before the brief
    // is stored, even inside the far join below, removes the thread at its next boot (`dropUnbriefed`).
    if (internal.owesBrief) this.oweBrief(meta.id, true)
    // The board's add on a host that does not hold the master: its standing rules come with the create, once the
    // create stands, and only where the master's own host has sent none (masterRules.ts seedMirror).
    if (meta.masterId && params.masterRules) this.masterRules.seedMirror(meta.masterId, params.masterRules)
    if (params.queue) this.queueOptIn.add(id)
    // Born folded: an empty row at seq 0, and a warm task fold so the
    // first append never walks a log.
    this.putFold(toFoldRow(id, newFoldState()))
    this.todoFolds.set(id, newTodoFold())
    this.notifyMeta(meta)
    // The account the thread will spend from, shown before its first spawn.
    this.expectAccount(id)
    const created = this.store.getSession(id) ?? meta
    // A root thread made here for a master on another host joins that master's batch there before its first send,
    // whatever started it (Auto-start, Start build, app_start_thread, a board join): its starter's owner takes it in.
    // The starters: the root its membership came through (a subagent's start joins through its root), else who
    // started it, and the planner whose plan it builds (orchestration.ts `farStarters`).
    if (created.masterId && !created.parentId && !this.store.getSession(created.masterId)) {
      const planner = created.planPath ? plannerOf(this.everyRow(), created, (x) => this.workspaceIdOf(x)) : null
      this.joinFarMaster?.(created, farStarters(created, planner?.id, (x) => this.store.getSession(x) ?? null))
    }
    // Its steps now; its block, its seed and the old master's archive at its first message (successorAtFirst).
    if (successor) successor.started(created)
    if (params.parentId) {
      this.append(params.parentId, { type: 'agent-spawned', childSessionId: created.id })
    }
    // What the thread is about (a task, a mail, an event): Work links it once the row exists.
    if (params.about) for (const listener of this.aboutListeners) listener(created, params.about)
    // A build starting from a plan links to its planning thread and back,
    // leaves a handoff row there, and archives it when plans.archiveAfterStart
    // says so (planFlow.ts): the conversation is over, the plan file carries
    // the context. Archiving touches nothing the models use — mirrors and
    // the plan doc stay, and any send into the thread revives it.
    // startWith runs it once the build's first row is stored instead.
    if (internal.handoff !== false) linkPlanHandoff(this.planFlow(), created)
    // A plan written for one milestone of the project plan hands that
    // milestone to the build: landing the build ticks it (projectPlan.ts).
    if (created.planPath && (created.threadType === 'implementation' || created.threadType === 'orchestration')) {
      inheritMilestoneLink(
        this.store,
        created,
        plannerOf(this.everyRow(), created, (x) => this.workspaceIdOf(x))
      )
    }
    // A requested goal waits for the kickoff message (send() applies it
    // just before the text), so goal and work arrive in order.
    if (params.goal?.trim()) this.pendingGoals.set(id, params.goal.trim())
    // Start the harness eagerly so status/errors surface immediately; a
    // thread that will queue (its `after`, the running cap) boots when it
    // starts instead, so a queued thread holds no process. A create with
    // folded steps (`eager: false`) boots after them: a step may change
    // what the spawn reads (the Mac bridge, a mail chat's narrowing), and
    // a step that dropped an eager boot raced the first send waiting on it
    // (J12: the message went into a harness our own dispose then killed).
    // The board's add of a thread for a master another host holds (the window sends that master's rules with it; a
    // thread that host started here comes with none, and is its already): that host takes it in before anything runs,
    // so its end waits for it, a later edit reaches it and its landing counts there (crossHostAgents.ts joinMaster).
    // Not taken in (a host out of reach, one from before thread.join), the create is refused and leaves nothing: the
    // board shows the refusal and he adds it again, never a thread working outside the batch it shows in.
    if (created.masterId && params.masterRules && !created.parentId && !this.store.getSession(created.masterId)) await this.joinFar(created, created.masterId)
    if (internal.eager !== false && this.scheduler.admit(created, { first: true, optIn: this.wantsQueue(created) }) === 'start') {
      void this.handleFor(created.id).catch(() => {})
    }
    return created
  }

  /** The master's host asked to take a thread in, waited for FAR_JOIN_WAIT_MS at most; refused or late, the thread is deleted and the create throws. */
  private async joinFar(created: SessionMeta, masterId: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const answer = await Promise.race([
      joinFarMaster(created, masterId).catch(() => ({ joined: false }) as { joined: boolean; why?: string }),
      new Promise<{ joined: boolean; why?: string }>((resolve) => (timer = setTimeout(() => resolve({ joined: false }), FAR_JOIN_WAIT_MS)))
    ]).finally(() => clearTimeout(timer))
    if (answer.joined) return
    await this.delete(created.id).catch(() => {})
    // The master's host's own reason when it gave one; else it was out of reach, or an older Docket.
    const why = answer.why ?? 'out of reach, or an older Docket there'
    throw new Error(`the master's host did not take this thread into its batch (${why}); nothing was started${answer.why ? '' : ', add it again'}`)
  }

  /** Point a thread at the run settings a send or a continue asks for.
   *  A model id names its harness (resolveModel): asking this thread for
   *  another provider's model switches the thread to that provider rather
   *  than handing the harness a model it will reject. Returns the updated
   *  row and, on a provider switch, the transcript handoff the first
   *  message to the new harness must carry. */
  /** Why a message's run settings are refused, before anything is changed: a Work thread never switches to a harness
   *  with no fence, nor does a marked code thread (fencedSession, docs/agents/workspace-links.md). */
  private runSettingsRefusal(meta: SessionMeta, opts?: RunSettings): string | null {
    // A sister moves to no harness the host cannot keep from its shell (docs/agents/sister.md).
    if (this.store.sisterOf(meta.id)) return sisterProviderRefusal(opts?.model ? resolveModel(opts?.provider ?? meta.provider, opts.model).provider : (opts?.provider ?? meta.provider))
    // A fenced model-test thread moves to no harness its fence is not proven on (modelTests/fence.ts).
    const trial = trialMarkOf(meta.id)
    if (trial?.fenced) {
      const refused = trialProviderRefusal(opts?.model ? resolveModel(opts?.provider ?? meta.provider, opts.model).provider : (opts?.provider ?? meta.provider), true)
      if (refused) return refused
    }
    if (!fencedSession(meta)) return null
    const provider = opts?.model ? resolveModel(opts?.provider ?? meta.provider, opts.model).provider : (opts?.provider ?? meta.provider)
    return workProviderRefusal(provider)
  }

  private async applyRunSettings(
    sessionId: string,
    meta: SessionMeta,
    opts?: RunSettings
  ): Promise<{ meta: SessionMeta; handoff: string }> {
    const routed = opts?.model
      ? resolveModel(opts?.provider ?? meta.provider, opts.model)
      : { provider: opts?.provider ?? meta.provider, model: undefined }
    const unfenced = this.runSettingsRefusal(meta, opts)
    if (unfenced) throw new WorkRefused(unfenced)
    const provider = routed.provider
    const asked = opts?.reasoning ?? meta.reasoning
    // A mode rung (`persistent`) stays only on a model that lists it: a thread moved to another model or harness
    // takes that one's own default, never its top step, and never runs a day there.
    const reasoning = isModeRung(asked) ? clampReasoning(provider, routed.model ?? (provider !== meta.provider ? CATALOG[provider].defaultModel : meta.model), asked) : asked
    let handoff = ''
    if (provider !== meta.provider) {
      // Cross-harness switch: native resume can't follow, so the next
      // harness starts a fresh native session seeded with the transcript.
      handoff = handoffFromLog(this.store, sessionId)
      await this.dropHandle(sessionId)
      if (this.closed) return { meta, handoff }
      // The old engine's accounting means nothing to the new one.
      this.liveContexts.delete(sessionId)
      this.store.setSessionContext(sessionId, null)
      const next = this.store.updateSession(sessionId, {
        provider,
        model: routed.model ?? CATALOG[provider].defaultModel,
        reasoning,
        nativeId: null,
        ...(meta.context1m && !keepsWiderWindow(provider, routed.model ?? CATALOG[provider].defaultModel) ? { context1m: false } : {})
      })
      if (next) {
        meta = next
        this.notifyMeta(next)
        // Another harness, another provider's accounts.
        this.setAccount(sessionId, null)
        this.expectAccount(sessionId, { fresh: true })
        meta = this.store.getSession(sessionId) ?? meta
      }
    } else {
      // Per-message model/reasoning: persist the change and drop the live
      // handle — the next handleFor() boots the harness fresh (resume keeps
      // the conversation) with the new settings.
      const model = routed.model ?? meta.model
      const modelChanged = model !== meta.model
      if (modelChanged || reasoning !== meta.reasoning) {
        // An effort alone rides the next turn on a harness that takes it per turn (`liveTune`): nothing reboots.
        if (modelChanged || BUILT_IN_DRIVERS[provider]?.liveTune !== true) await this.dropHandle(sessionId)
        if (this.closed) return { meta, handoff }
        const next = this.store.updateSession(sessionId, { model, reasoning, ...(modelChanged && meta.context1m && !keepsWiderWindow(provider, model) ? { context1m: false } : {}) })
        if (next) {
          meta = next
          this.notifyMeta(next)
          // The pick depends on the model's windows (a Fable cap, say).
          if (modelChanged) {
            this.expectAccount(sessionId, { fresh: true })
            meta = this.store.getSession(sessionId) ?? meta
          }
        }
      }
    }
    return { meta, handoff }
  }

  private writerNeedsPress(id: string): boolean {
    return writerNeedsPress(key => this.store.getSession(key), id)
  }

  /** One admission rule, before the queue, live steer, answer or report.
   * A remote writer's id belongs to its host. That host carries the answer. */
  admitThreadWrite(target: string, writer: string | true): void {
    if (writer !== true && !this.writerNeedsPress(writer)) return
    this.assertNotMoving(target)
    if (!this.store.getSession(target)?.projectPress) this.store.requireProjectPress(target)
  }

  private admitMessage(target: string, by?: UserTextBy): void {
    if (by?.kind === 'thread' && !by.environmentId) this.admitThreadWrite(target, by.sessionId)
  }

  /** One message into a thread (sendTurn). A /compact typed straight takes the one-compaction claim at admission, as
   *  the Compact press and the queue do: one sent while another boots, runs or waits is that one, never a second. A
   *  claim the send did not use (it queued, or nothing went) is let go; one the queue released is its own. */
  async send(sessionId: string, text: string, opts?: SendArgs): Promise<SendOutcome> {
    this.admitMessage(sessionId, opts?.by)
    // A sound a window sent as a file is a sound from here on: its row says so and its driver reads it.
    if (opts?.attachments?.length) opts = { ...opts, attachments: withAudioKind(opts.attachments) }
    // A marked root an older version left in a shared checkout takes nothing more, a steer into its live turn neither (R2-S4).
    if (this.legacySharedMarked(sessionId)) throw new WorkRefused(LEGACY_SHARED_MARKED)
    // A /compact while the start owed is a compaction is that one.
    if (!opts?.still && !opts?.forward && isCompactCommand(text) && this.owesCompaction(sessionId)) return 'queued'
    // Input behind a start the scheduler owes waits behind it, a /compact too, before any compaction is claimed.
    if (!opts?.still && this.heldBehindOwed(sessionId, text, opts)) return 'queued'
    const command = !opts?.forward && isCompactCommand(text)
    const waiting = this.queues.get(sessionId)?.some(isQueuedCommand) ?? false
    // Words wait behind a compaction, admitted or waiting in the queue, from any door (his pane, another pane, the
    // phone, a forward, a master's message): the queue lets them go after it. Its own released items pass.
    // So do they behind words that waited since before the boot (`sendKeptQueues`). An archived thread is back before
    // they join, as sendTurn brings it back: nothing lets go of a shelved thread's queue.
    if (!command && !opts?.echoed && !opts?.released && (this.compactions.has(sessionId) || waiting || this.keptWaits(sessionId))) {
      this.revive(sessionId)
      const { onStored: _stored, owed: _owed, ...kept } = opts ?? {}
      this.queueAdd(sessionId, text, kept)
      return 'queued'
    }
    // A thread an update's drain parked takes nothing in while the door is shut (a report, a host line, his message):
    // it waits in the thread's queue, and goes after the turn the resume brings back. Its harness stays down.
    if (!opts?.echoed && !opts?.released && this.scheduler.closed && this.updateParked.has(sessionId) && !this.handles.has(sessionId) && !this.starting.has(sessionId)) {
      const { onStored: _stored, owed: _owed, ...kept } = opts ?? {}
      this.queueAdd(sessionId, text, kept)
      return 'queued'
    }
    if (!command || opts?.echoed || opts?.released) {
      if (!opts?.owed) return this.sendTurn(sessionId, text, opts)
      // An owed brief that did not reach its driver in this process (a harness that failed, a queue that held it) is
      // owed no more: only a host that stops keeps it for the boot.
      try {
        return await this.sendTurn(sessionId, text, opts)
      } finally {
        if (!this.closed) this.dropKeptOwed(sessionId, text)
      }
    }
    if (this.compactions.has(sessionId)) return 'sent'
    // The one waiting is this one: it waits still (a thread at rest lets it go now).
    if (waiting) {
      this.drainIfSettled(sessionId, false)
      return 'queued'
    }
    // Into a live turn it waits in the queue (sendTurn), and the queued item is its claim.
    if (PHASE_STATUSES.has(this.store.getSession(sessionId)?.status ?? 'idle')) return this.sendTurn(sessionId, text, opts)
    this.compactions.add(sessionId)
    const outcome = await this.sendTurn(sessionId, text, opts).catch((err: unknown) => {
      this.compactions.delete(sessionId)
      this.drainIfSettled(sessionId, false)
      throw err
    })
    if (outcome !== 'sent') this.compactions.delete(sessionId)
    // A compaction that never began lets go of what waited behind it (one put back in the queue waits its own turn).
    if (outcome === 'failed') this.drainIfSettled(sessionId, false)
    return outcome
  }

  private async sendTurn(
    sessionId: string,
    text: string,
    opts?: SendArgs
  ): Promise<SendOutcome> {
    // The hook is startWith's alone: never on a queued item or a retry.
    if (this.closed) return 'failed'
    const { onStored, gate, owed, ts: queuedAt, ask: marked, still: kickoff, cause: standDownCause, handing, ...rest } = opts ?? {}
    // A question starts nothing: it opens no pass, whatever button sent it.
    opts = asksQuestion(text, marked) ? { ...rest, ask: true, newPass: false } : rest
    // A message off the queue keeps when he submitted it, on its row: what was sent after what (looks.ts heard).
    if (queuedAt !== undefined) opts = { ...opts, submittedAt: queuedAt }
    let meta = this.store.getSession(sessionId)
    if (!meta) throw new Error(`unknown session: ${sessionId}`)
    this.assertNotMoving(sessionId)
    // While the scheduler owes this thread its start, every other input waits behind it as a plain queued message: no
    // row until it goes, saved apart from the record across a restart (`saved_queues`). The owed start goes first.
    if (!kickoff && this.owesStart(sessionId)) {
      this.queueAdd(sessionId, text, opts as QueuedSendOpts)
      return 'queued'
    }
    // Someone wrote to it: its next settle is theirs to hear, watching or not (quietWatchSettle).
    if (turnByOf(opts.by) !== 'app') this.writtenSince.set(sessionId, true)
    // A thread that may not run at all (a mail chat whose Mail did not load) refuses the message, nothing stored.
    const refused = this.turnRefusalOf?.(sessionId)
    if (refused) throw new Error(refused)
    // Nor one whose run settings the thread's fence refuses: asked here, before his word changes anything.
    const fence = this.runSettingsRefusal(meta, opts)
    if (fence) throw new WorkRefused(fence)
    // A nudge on another model booting or preparing for this thread, its claim still standing: his word that names no
    // model takes that model, read before his word ends the claim (M1).
    const lent = opts.model === undefined ? this.lent.get(sessionId) : undefined
    const lend = lent?.still() ? lent.model : null
    // A word from anyone but the app is a new turn: a resume's claim on the stop it answered ends here (`wordsOf`).
    if (turnByOf(opts.by) !== 'app') this.words.set(sessionId, this.wordsOf(sessionId) + 1)
    // He is here, and the message is taken: the night's count of host resumes starts over for this thread and what is
    // under it, and its own stop is his now, so a host resume claimed before this send sends nothing after it.
    if (opts.by && writtenByOwner(opts.by)) {
      this.resumer.heard(sessionId)
      this.resumer.halted([sessionId])
    }
    // His message into a thread that waits on a question answers the card (answerByMessage). With files it goes
    // into the turn as a steer, and the card is answered with a pointer once the harness has it.
    // The turn this message is sent into, read before anything is awaited: a steer that lands in a later one is that turn's own.
    const enteredTurn = this.steerEra.get(sessionId)
    // And the harness that turn runs on: a message a replacement takes is its own opening one.
    const heldAtEntry = this.handles.get(sessionId)
    // A /compact into a live turn waits for its end as the command, however it came (a window that took the thread
    // for idle sends it straight): never words inside the turn, and never the answer to a card the turn waits on.
    if (!opts.echoed && !opts.forward && isCompactCommand(text) && (meta.status === 'running' || meta.status === 'starting' || meta.status === 'waiting')) {
      this.queueAdd(sessionId, text, opts)
      return 'queued'
    }
    if (!opts.echoed) {
      const card = this.answerByMessage(sessionId, text, { by: opts.by, steerId: opts.steerId, files: !!opts.attachments?.length, ask: opts.ask, order: opts.order, provider: opts.provider, model: opts.model, forward: opts.forward, submittedAt: opts.submittedAt })
      if (card === 'answered') return 'sent'
      if (card === 'steer') opts = { ...opts, steer: true, steerId: opts.steerId ?? randomUUID() }
    }
    // The queue item's insertion time follows the send when the scheduler releases it.
    this.spans.begin(sessionId, queuedAt)
    // His Stop held a master's report wakes: this send, a turn he permits, takes them and ends the hold (R2-S3, R4-S2).
    const afterStop = this.heldByStop(sessionId)
    this.permitAfterStop(sessionId)
    // A turn starts: a master the person stopped watching may watch again after it.
    this.stopWatching.delete(sessionId)
    // A new turn is never the old stop.
    this.stopping.delete(sessionId)
    this.stopAnswered.delete(sessionId)
    this.letAnswer.delete(sessionId)
    this.compactionFailed.delete(sessionId)
    this.stopBooting.delete(sessionId)
    this.quietSettles.delete(sessionId)
    // A sister's question carries no project preamble: she reads no house rules, only his words and her lead.
    const sisterTurn = this.store.sisterOf(sessionId) !== null
    // Resolve a remote member before either first-stamp path. An echoed
    // send already has its stamp and must not pick up later changes.
    let remoteRules: string | undefined
    if (!sisterTurn && this.remoteProjectRules && meta.projectId && !opts.echoed && opts.preamble !== false &&
        (opts.first ?? (this.store.owesFirst(sessionId) || !this.store.hasUserText(sessionId)))) {
      const project = this.store.getProject(meta.projectId)
      const read = project && this.remoteProjectRules(project, meta)
      if (read) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const timeout = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), PROJECT_RULE_WAIT_MS) })
        remoteRules = await Promise.race([read, timeout]).finally(() => clearTimeout(timer))
        if (this.closed) return 'failed'
      }
    }
    // A paused tree accepts no harness input. User work stays ordered in the
    // same queue and releases only after the resumed turn settles.
    if (this.isTreePaused(sessionId)) {
      this.spans.drop(sessionId)
      // A first message is stored as its row now, as a queued first send
      // stores it: a thread started under a paused parent lists with its
      // brief, and a restart before the resume keeps it.
      if (!opts?.echoed && !this.store.hasUserText(sessionId)) {
        // A successor's first message held here carries its seed and block as any first message does.
        const successor = this.takeSuccessor(sessionId)
        const held = successor?.seed ? { ...opts, attachments: [...(opts?.attachments ?? []), successor.seed] } : opts
        gate?.()
        this.storeUserRow(sessionId, meta, text, sisterTurn ? null : this.firstStamp(meta, text, { ...held, remoteRules, ...(successor ? { successor: successor.block } : {}) }), held, onStored)
        this.archiveFollowed(sessionId, successor)
        this.queueAdd(sessionId, text, { ...held, echoed: { first: true } })
      } else this.queueAdd(sessionId, text, opts)
      return 'queued'
    }
    // A real message starts a fresh turn — the error taint belongs to the
    // one that died. (The pass's own handle.send bypasses this method.)
    this.erroredTurns.delete(sessionId)
    // A message moves a held thread on (a cap hold, a stop the host held reports for): the reports parked meanwhile ride ahead of it.
    const held = this.resumer.holds(sessionId)
    // So do reports parked without a wake (a quiet watch settle): this message is the wake they ride.
    // The watchdog's retry, sent as it was handed, carries none: they stay on the list for the settle after it.
    const carry = this.releaseCapHold(sessionId) || held || afterStop || this.pendingReports.get(sessionId)?.some((r) => r.held)
    if (carry && !opts?.prepared) this.carryReports(sessionId)
    // A completed plan stays complete through a message: it opens again only when a turn changes it (reopenIfPlanEdited).
    meta = this.store.getSession(sessionId) ?? meta
    // Zeron unarchive-on-send: a message into an archived thread revives it.
    meta = this.revive(sessionId) ?? meta
    // Typed goal control: codex parses no slash commands, so `/goal …` on
    // a codex thread routes to the goal RPCs instead of a turn (claude
    // runs /goal natively — it passes through as a normal message). The
    // typed text is not logged; the harness's goal event is the record.
    if (meta.provider === 'codex' && !opts.forward) {
      const goalCmd = /^\/goal(?:\s+([\s\S]+))?$/.exec(text.trim())
      if (goalCmd) {
        const condition = goalCmd[1]?.trim()
        if (condition && condition.toLowerCase() !== 'clear') {
          await this.setGoal(sessionId, condition)
        } else {
          await this.clearGoal(sessionId)
        }
        this.spans.drop(sessionId)
        return 'sent'
      }
    }
    // A thread the fallback moved goes back to Fable at a turn's start, never inside one, when his word names no model.
    const named = opts.model !== undefined || opts.provider !== undefined
    const back = !named && !lend ? this.fableReturnOf(meta) : null
    // The return's model rides this turn's settings alone, never the message's options: an echo of it (queued, saved)
    // would read as a model he named.
    const switched = await this.applyRunSettings(sessionId, meta, back ? { ...opts, model: back.model } : opts)
    if (this.closed) return 'failed'
    meta = switched.meta
    if (back && meta.model === back.model) {
      this.store.putFableFall(sessionId, { ...back, returnedAt: this.limitClock() })
      this.append(sessionId, { type: 'notice', kind: 'limit', message: backOnWords(back.model) })
    } else if (named) this.store.putFableFall(sessionId, null)
    // A model named on purpose is his, the one it is on included: the fallback's own nudge never comes this way.
    // His turn goes on the harness the nudge booted: its model is the turn's, written below with his row, in one step.
    const taken = lend && meta.model !== lend ? { model: lend, from: meta.model } : null
    if (taken) meta = { ...meta, model: taken.model }
    const handoff = switched.handoff || this.lostNativeHandoff(meta)
    // A thread whose model, effort, pin or account moved since its harness
    // spawned (a tune on a watching thread, a failover) boots fresh for this
    // turn; a steer into a live turn keeps its stream.
    const at = this.store.getSession(sessionId)?.status
    if (at !== 'running' && at !== 'starting' && at !== 'waiting') await this.rebootIfStale(sessionId, taken?.model)
    else this.hearServers(sessionId, true)
    if (this.closed) return 'failed'
    // The visible transcript carries only what the user typed; thread-type
    // preambles ride along on the first message, provider-agnostic.
    const firstOwed = !isCompactCommand(text) && this.store.owesFirst(sessionId)
    const first = opts?.echoed ? opts.echoed.first : (opts?.first ?? (firstOwed || !this.store.hasUserText(sessionId)))
    // The rules owed are discharged only once a turn carrying them reaches its harness (a refused setup keeps them).
    const discharges = first && firstOwed
    // A successor master's first message: the old master's digest rides as a file and its block closes the stamp
    // (masterSuccessor.ts); a retry of a queued one carries both already.
    const successor = first && !opts?.echoed ? this.takeSuccessor(sessionId) : null
    if (successor?.seed) opts = { ...opts, attachments: [...(opts?.attachments ?? []), successor.seed] }
    this.notesReminderSent.delete(sessionId)
    this.notesStreaks.delete(sessionId)
    this.compactionTimes.delete(sessionId)
    const attachments = opts?.attachments?.length ? opts.attachments : undefined
    // The project preamble (projectPreamble.ts) rides the FIRST message of
    // every thread started in a project, on every start path — all of them
    // end here. A retry of an echoed send reads the stamp its row already
    // carries, so the harness gets the same text the transcript shows.
    // (Its job may have come while this waited: the first message says what the row says now.)
    const mark = first ? this.store.getSession(sessionId)?.linkFrom : null
    if (mark) meta = { ...meta, linkFrom: mark }
    const stamp = !first || sisterTurn ? null : opts?.echoed ? this.store.firstUserPreamble(sessionId) : this.firstStamp(meta, text, { ...opts, remoteRules, ...(successor ? { successor: successor.block } : {}) })
    // What the user sees moves NOW: the user row and a 'starting' status
    // land before the harness boots and before the undo baseline is taken,
    // so busySince anchors to the send and the header chip goes live at
    // once. A message that waited minutes here once sat behind a slow
    // checkpoint status on the store's per-session chain.
    // The model his turn took and his row reach disk together: nothing is awaited between the two writes.
    if (!opts?.echoed) gate?.()
    if (taken) {
      // His word took the fallback's Opus 5.6 while its nudge booted: the move is still the fallback's.
      this.recordFall(sessionId, taken.model)
      const next = this.store.updateSession(sessionId, { model: taken.model })
      if (next) {
        meta = next
        this.notifyMeta(next)
      }
    }
    // A kept far start's first message owes its driver the brief from this write on (`owed`): its record goes in the
    // row's own transaction (both on disk or neither), and goes again as the driver is handed it (`deliver`).
    // A board order's row carries a receipt id of its own, never handed to the driver: a silence says it not delivered.
    // Every echo of the send keeps it (a start the scheduler holds, a send put back), so the row is the one stamped.
    const receiptId = opts?.receiptId ?? (opts?.order && !opts.steerId && !opts.echoed ? randomUUID() : undefined)
    // A release's halt count is that release's alone, and his counts live only in memory: an echo (saved, owed or put
    // back) carries none, and the release that sends it again binds its own.
    const echo = (): QueuedSendOpts => {
      const { haltsAt: _bound, refused: _refused, ...kept } = opts ?? {}
      return { ...kept, ...(receiptId ? { receiptId } : {}), echoed: { first } }
    }
    const owedRecord = owed && first && !opts?.echoed ? { kind: 'brief' as const, input: { text, opts: { ...echo(), ts: Date.now() } }, state: 'picked' as const } : null
    // A released item's saved copy becomes its echo in the row's own transaction, so no boot finds one without the other.
    const within = owedRecord || handing ? (): void => {
      if (owedRecord) this.store.putOwedStart(sessionId, owedRecord)
      handing?.stored(echo())
    } : undefined
    if (!opts?.echoed) this.storeUserRow(sessionId, meta, text, first ? stamp : undefined, receiptId ? { ...opts, steerId: receiptId } : opts, onStored, within)
    if (!opts?.echoed && !first) handing?.stored(echo())
    if (taken) this.store.flushEvents()
    // The old master is archived once its successor's first message is on record, when its batch has closed.
    this.archiveFollowed(sessionId, successor)
    // The queue (scheduler.ts) holds a send here for two reasons: a first
    // message on a thread that opted in (`queue: true`, or a master's
    // child) whose `after` sibling has not settled, and the running cap
    // (admission.ts) for any send that needs a harness not there (a thread
    // whose create found no slot, one whose handle the idle sweep dropped);
    // a thread with a harness up already holds its slot. The user row and
    // its stamp are stored exactly as a held-back boot stores them; the
    // message waits at the front of the queue and `startQueued` sends it.
    const harness = this.handles.has(sessionId) || this.starting.has(sessionId)
    // A message into a turn already open goes in; one that would open a turn waits while an update drains (`opens`).
    const turnOpen = ((at) => at === 'running' || at === 'starting' || at === 'waiting')(this.row(sessionId)?.status)
    if (!opts?.echoed && !sisterTurn && this.scheduler.admit(meta, { first, optIn: this.wantsQueue(meta), harness, opens: !turnOpen }) === 'queue') {
      this.spans.drop(sessionId)
      this.queueOptIn.delete(sessionId)
      this.append(sessionId, { type: 'status', status: 'queued' })
      // The start the scheduler owes it, one record on disk: this message, unless it owes one already (then this one
      // waits behind it in the queue, a follow-up).
      this.store.putOwedStart(sessionId, { kind: 'brief', input: { text, opts: { ...echo(), ts: Date.now() } }, state: 'waiting' })
      // What waits behind it is kept with it from this write on.
      this.notifyQueue(sessionId)
      if (opts?.steerId) this.stampSteer(sessionId, opts.steerId, 'queued')
      this.scheduler.schedule()
      return 'queued'
    }
    this.queueOptIn.delete(sessionId)
    // A steer into a live turn keeps its running status; everything else
    // (idle, error, watching) is starting a turn.
    const status = this.store.getSession(sessionId)?.status
    const by = turnByOf(opts?.by)
    if (by === 'person') this.readThrough.delete(sessionId)
    // The turn a question opens ends with no completed-turn pass; any other message, into it or after it, clears that.
    if (opts?.ask && status !== 'running' && status !== 'starting' && status !== 'waiting') this.askTurns.add(sessionId)
    else if (!opts?.ask) this.askTurns.delete(sessionId)
    if (status !== 'running' && status !== 'starting' && status !== 'waiting') {
      this.nextTurnBy.set(sessionId, by)
      this.append(sessionId, { type: 'status', status: 'starting' })
      // The socket the turn's first request will ride, opened while the
      // harness boots or wakes; a steer into a live turn already has one.
      this.preconnectFor(meta)
    } else if (by === 'person') this.turnBy.set(sessionId, 'person')
    void this.armBaseline(sessionId)
    const retry: QueuedSendOpts = echo()
    // A queued kickoff his Pause or Stop overtook (the driver stood it down at its dispatch, or its boot failed after):
    // nothing reached the harness, and `startQueued` settles it (`cancelledStart`), whichever word it was.
    const stoodDown = (): SendOutcome => {
      // A released item his Archive or Delete overtook is held; a watchdog retry his Stop or Pause ended is the retry's.
      // An Archive or Delete holds it, even though its teardown counts as a halt; only his own Stop or Pause ends it.
      if (handing && (this.tornDown(sessionId) || !(retryStill && !retryStill()))) return heldBack()
      this.spans.drop(sessionId)
      // A plain message the queue released goes back to the front, its row kept: his Stop ended the turn it would have
      // opened, never his words. The watchdog's retry and a board order are never put back.
      const putBack = !!retryStill && !opts?.silenceRetry && !opts?.order
      if (putBack) {
        // A release's item is saved at the head already: it goes back as that one copy.
        if (handing) handing.back()
        else this.queueAdd(sessionId, text, retry, true)
        if (steerId) this.stampSteer(sessionId, steerId, 'queued')
      } else {
        // An order's own row says not delivered, by its steer id or, released from the queue, its receipt id.
        const own = steerId ?? (retryStill && opts?.order ? receiptId : undefined)
        if (own) this.stampSteer(sessionId, own, 'failed', { reason: 'the thread was stopped before its harness took the message' })
      }
      if (retryStill) {
        // The turn it would have opened is settled here, the reports a retry carried owed again, and, unless the message
        // went back, what waits behind it goes through the one release once this send lets go.
        this.parkReports(sessionId, this.takeRetryReports(sessionId))
        if (isWorking(this.row(sessionId)?.status)) this.append(sessionId, { type: 'status', status: 'idle' })
        // A release his Pause alone stood down (no Stop of his since it took the item) lets the queue go as a settle would,
        // once the tree is unpaused: his Resume may have come first.
        if (!putBack || (handing && !handing.stopped()))
          setTimeout(() => {
            if (!this.closed) this.releaseHeld(this.rootSessionOf(sessionId))
          }, 0)
      }
      // The answer says what the host kept: a message put back is queued (it goes once later); failed only when nothing
      // is left to deliver.
      return putBack ? 'queued' : 'failed'
    }
    // A released queue item the release no longer holds (his Archive or Delete since; a host going down) goes nowhere:
    // its row stays, and it waits at the front of the queue as the echo (the thread's next release after his Restore),
    // or, on a host going down, stays saved for the boot. A thread deleted meanwhile keeps nothing.
    const heldBack = (): SendOutcome => {
      this.spans.drop(sessionId)
      if (this.closed) return 'failed'
      if (!this.store.getSession(sessionId)) return 'failed'
      handing?.back()
      if (isWorking(this.row(sessionId)?.status)) this.append(sessionId, { type: 'status', status: 'idle' })
      return 'queued'
    }
    // A queue release (the watchdog's retry among them) goes only while no Stop or Pause of his has come since it was
    // released (a retry: since it was queued): read after the boot (a retry: and the old harness's teardown), and by the
    // driver at its dispatch with the release's own check, as one `still` (SendOpts.still).
    const haltsAt = opts?.haltsAt
    const retryStill =
      haltsAt === undefined ? undefined : (): boolean => !this.closed && this.haltsOf(sessionId) === haltsAt && !this.isTreePaused(sessionId)
    // A board order the harness may have taken ends at its own row's receipt (its steer id, else its receipt id): sent,
    // moving an old Queued on, never over a received echo or his Stop's verdict. Nothing puts it back.
    const uncertain = (): SendOutcome => {
      this.spans.drop(sessionId)
      this.stampUncertain(sessionId, steerId ?? receiptId)
      return 'sent'
    }
    let handle: DriverHandle
    const hadHandle = this.handles.has(sessionId)
    const steerId = opts?.steerId
    const handleAt = performance.now()
    // No harness boots for an item the release no longer holds.
    if (handing && !handing.holds()) return heldBack()
    // A sister's `<batch-now>` lead depends only on her master's batch, not on her harness handle:
    // start building it in parallel with `handleFor` so cold boot and board read never serialize.
    const sisterCommand = !opts?.forward && isCompactCommand(text)
    const sisterLeadP = sisterTurn && !sisterCommand && !opts?.prepared && this.sisterLead
      ? this.sisterLead(sessionId).catch(() => null)
      : null
    try {
      handle = await this.handleFor(sessionId)
      this.spans.handleWait(sessionId, performance.now() - handleAt)
    } catch (err) {
      this.spans.drop(sessionId)
      if (this.closed) return 'failed'
      // The person stopped the thread while it booted: the rows are written
      // and the message stays on the transcript, undelivered.
      if (err instanceof BootStopped) {
        // The watchdog's retry his Stop ended during the replacement's boot: the one exit for a retry he stopped.
        if (retryStill) return stoodDown()
        if (steerId) this.stampSteer(sessionId, steerId, 'failed', { reason: 'the thread was stopped before its harness started' })
        return 'failed'
      }
      if (steerId) this.stampSteer(sessionId, steerId, 'failed', { reason: `the harness did not start: ${err instanceof Error ? err.message : String(err)}` })
      // The boot it took the model of failed: the row is on the model it had again, the reason on it, his text kept.
      if (taken && this.row(sessionId)?.model === taken.model) {
        const next = this.store.updateSession(sessionId, { model: taken.from })
        if (next) this.notifyMeta(next)
      }
      // A kickoff his Pause or Stop overtook while it booted stands down as at its dispatch: its owed start decides.
      if (standDownCause?.()) return stoodDown()
      // A release whose halt check has failed (his Pause or Stop since it took the item) leaves through the stand-down
      // before any put-back: an order ends on its own receipt, a plain message goes back once, an Archive holds it.
      if (retryStill && !retryStill()) return stoodDown()
      // It joined a boot that writes nothing of its own (`quietBoots`): the reason is this message's to say.
      if (err instanceof JobNotReady && isWorking(this.row(sessionId)?.status)) {
        this.append(sessionId, { type: 'error', message: err.message })
        this.append(sessionId, { type: 'status', status: 'error' })
      }
      // The harness never started — a missing binary, a logged-out CLI.
      // handleFor has already put the reason on the transcript; hold the
      // message at the front of the queue instead of dropping it, so once
      // the cause is fixed the thread runs what the user actually asked for
      // rather than an empty continue. A released item goes back as its release's one copy.
      if (handing) handing.back()
      else this.queueAdd(sessionId, text, retry, true)
      return 'queued'
    }
    if (this.closed) return 'failed'
    if (retryStill && !retryStill()) return stoodDown()
    // A handle booted for this send said `warm` or `cold` itself. One already
    // up is `live`, except on the first send after its boot: an eager create
    // or a focus boot spawned it ahead of the send, and how it came up
    // (`warm`, `cold`, `live boot=focus`) is what the span reports.
    const focusBooted = this.focusBooted.delete(sessionId)
    const booted = this.bootedAs.get(sessionId)
    this.bootedAs.delete(sessionId)
    this.spans.mark(sessionId, 'handle', hadHandle ? (focusBooted ? 'live boot=focus' : (booted ?? 'live')) : undefined)
    this.lastActivity.set(sessionId, Date.now())
    // A goal passed to session.create lands here, ahead of the kickoff:
    // claude queues its /goal turn first, codex sets the RPC before
    // turn/start. Failure (no goal support, logged out) never blocks the
    // kickoff itself.
    const pendingGoal = this.pendingGoals.get(sessionId)
    if (pendingGoal) {
      this.pendingGoals.delete(sessionId)
      try {
        await handle.setGoal?.(pendingGoal)
      } catch {
        // Goal support is optional; the kickoff still proceeds.
      }
    }
    if (this.closed) return 'failed'
    // What the harness reads of the person's words: a steer in its tag, a question in its own (notesPrompts.ts).
    // A thread's words to this one (its master's, its parent's) go in a tag that says whose they are (threadWord.ts);
    // a first message is the brief itself and needs none.
    const from = first ? null : this.wordFrom(meta, opts?.by)
    // A thread's word is read as its writer's before anything else: Send now on a queued master's message is its order, not his steer.
    const said = from
      ? wrapThreadWord(text, from, status === 'running' || status === 'starting' || status === 'waiting')
      : opts?.steer
        ? wrapSteer(text, opts.ask)
        : opts?.ask
          ? wrapAsk(text)
          : opts?.forward
            ? forwardForHarness(text)
            : text
    // A kickoff that waited in the queue is sent with the block it was stamped with. Its master's rules
    // may have changed since: what changed is read after that block and before the task, never ahead of it.
    const since = first && stamp ? this.masterRules.sinceStamp(sessionId) : null
    const opening = stamp && since?.line ? { ...stamp, text: `${stamp.text}\n\n${since.line}` } : stamp
    let out = opening ? (sessionScopeOf(meta) === 'work' ? composeWorkPreambled(opening, said) : composePreambled(opening, said)) : said
    // A retyped thread re-instructs on its next message: the new type's
    // preamble rides along once, prefaced so the model knows it replaces
    // the instructions the thread opened with.
    const retyped = !first && this.store.getRetyped(sessionId)
    if (retyped) this.store.setRetyped(sessionId, false)
    if ((first || retyped) && !sisterTurn) {
      // The workspace's design system, where it names one: a prototype builds from it, a build reads its one line.
      const parts = [threadPreamble(meta, meta.parentId ? undefined : { designSystem: this.designSystemOf(meta) })]
      // COMPUTER_MECHANICS, as its own part, for every codex and Muse thread that has the tools,
      // whatever its type (a subagent's threadPreamble is null); claude and agy read it in their system prompt
      const own = !mechanicsInSystemPrompt(meta.provider)
      if (own) parts.push(computerMechanicsFor(meta))
      // A Codex or Muse master reads the master block here; claude and agy read it in their system prompt.
      if (own && isMasterSession(meta)) parts.push(masterMechanicsFor(meta))
      // A top master's first turn reads what past batches here did, as counted facts (playbook/ledger.ts), once.
      if (first && this.topMaster(sessionId)) parts.push(this.beforeHereOf(sessionId))
      // Planning and research threads WRITE their planPath file (plan /
      // report) — only executing types read it as a brief. A subagent's
      // planPath is its findings file (a research explorer's angle file),
      // which its task already describes — never a plan to work from.
      if (
        meta.threadType !== 'planning' &&
        meta.threadType !== 'project-plan' &&
        meta.threadType !== 'research' &&
        meta.planPath &&
        !meta.parentId
      ) {
        parts.push(planSeed(meta.planPath))
        // The planning thread's notes travel with its plan: the decisions
        // and pointers it kept, ahead of any transcript digest.
        const planner = plannerOf(this.everyRow(), meta, (x) => this.workspaceIdOf(x))
        const planNotes = planner ? this.notes.textFor(planner.id) : null
        if (planner && planNotes) parts.push(notesForPlanHandoff(planNotes, planner.title))
      }
      const preamble = parts.filter(Boolean).join('\n\n')
      // The preamble carried the away mechanics (and the block, while away is on).
      if (preamble.includes(AWAY_MECHANICS)) this.awayToldAs.set(sessionId, this.awayDelivery(sessionId))
      if (preamble) {
        const note = retyped
          ? `The user CHANGED this thread's type mid-conversation. The instructions below REPLACE the ones this thread opened with — earlier turns may follow the old shape; from this message on, follow these.\n\n`
          : ''
        out = `<thread-instructions>\n${note}${preamble}\n</thread-instructions>\n\n${out}`
      }
      // A batch thread opens knowing its batch (batchContext.ts): the batch-mates this computer holds, named only
      // where this thread reads them whole, and one pointer to its master's notes. Whatever window started it.
      const masterId = first && !meta.parentId ? meta.masterId : null
      const batch = masterId ? await this.batchBlockOf(meta) : null
      if (batch) out = `${batch}\n\n${out}`
      // Shared context (M8): root project threads open knowing the project —
      // the journal, the sibling transcripts, the journal-append contract.
      if (first && !meta.parentId && meta.projectId) {
        const project = this.store.getProject(meta.projectId)
        if (project) {
          const ctx = this.contextOf(
            meta,
            project,
            // The batch block above speaks for the master and the batch's threads: the list holds neither.
            this.store.rootsOfProject(meta.projectId).filter((s) => !masterId || (s.id !== masterId && s.masterId !== masterId))
          )
          out = `${ctx}\n\n${out}`
        }
      }
    }
    // A thread adopted into a batch after its first message reads its batch block once, ahead of the next message its
    // harness takes (setBatchMembership): never with a compaction's command, never with a watchdog's retry as handed.
    const adopted = !sisterTurn && !first && !opts?.prepared && (opts?.forward || !isCompactCommand(text)) && this.store.getSetting(BATCH_OWED_PREFIX + sessionId) !== null
    if (adopted) {
      const batch = await this.batchBlockOf(meta)
      if (batch) out = `${batch}\n\n${out}`
    }
    // A NEW pass re-arms the task-list contract in-band: the thread
    // preamble that demanded it rode the FIRST message only, and by later
    // passes (or after a compaction) it can be gone from context — so
    // every pass opener carries the instruction itself.
    if (
      opts?.newPass &&
      !first &&
      (meta.threadType === 'implementation' || meta.threadType === 'orchestration')
    ) {
      out = `<new-pass>\nThis message begins a NEW pass. Your FIRST tool call — before any exploration, edit, or subagent — creates the fresh task list for THIS pass with whichever task tool this session has (one TaskCreate per task, or TodoWrite/update_plan), containing ONLY this pass's tasks. This holds for every pass no matter how small the request — the board renders nothing without it. Then work the list: one item in_progress at a time, completed the moment it's done.\n</new-pass>\n\n${out}`
    }
    if (handoff) out = `${handoff}\n\n${out}`
    // Lines the app held for the harness (the notes block after a
    // compaction, a reminder that found no live turn) ride ahead of this
    // message, inside the same send.
    // From here the held notices are taken, and with them the reports whose text they carry (a held thread's):
    // those leave the disk once this message is delivered, and go back on the list when it is not.
    let delivered = false
    let carried: AgentReport[] = []
    // The news the held lines carry, marked read once this send is delivered.
    let newsHeard = (): void => {}
    // This send until its harness answers it: the watchdog may claim it (recoverSilence).
    const flight: InFlightSend = { claimed: false }
    // A compaction sent straight holds the claim send() took for it (its settle clears it); one the queue released, the drain's.
    const command = !opts?.forward && isCompactCommand(text)
    try {
      // The stamp's change is held from here: this try's end tells its receipt (sentReports, parkReports).
      since?.take()
      // /compact is the command alone: the held lines (and the reports they carry) wait for the turn after it.
      // A watchdog's retry goes as it was handed (`prepared`): its held lines are in it already.
      // A sister's lead is the batch as it stands now and what he and the master last said, ahead of every question; no Work notice.
      const sisterLead = sisterLeadP ? await sisterLeadP : null
      const lead = sisterTurn
        ? (sisterLead?.text ?? null)
        : first && !command && !opts?.prepared
          ? await this.firstNoticeOf(sessionId)
          : null
      const held = command || opts?.prepared ? null : this.takeNotices(sessionId)
      if (held) newsHeard = sisterLead?.heard ?? held.heard
      const notices = command ? '' : [lead, held?.text].filter(Boolean).join('\n\n')
      if (notices) out = `${notices}\n\n${out}`
      if (!command && !opts?.prepared) carried = this.takeCarried(sessionId)
      // The watchdog's retry carries the reports its input holds (recoverSilence): delivered with it, or owed again.
      else if (opts?.prepared) carried = this.takeRetryReports(sessionId)
      // Thread references (M9): each referenced thread becomes a fresh local
      // digest file; the @thread:<id> token is rewritten to its path (every
      // harness follows @path). Projectless sessions get the digest inline.
      // A thread on another host (`@thread:<host>:<id>`, the attachment's
      // environmentId) is read from its host (thread.read) into the same
      // file, or named as unreachable.
      const here = meta.projectId ? this.store.getProject(meta.projectId) : null
      const threadRefs = attachments?.filter((a) => a.kind === 'thread' && a.sessionId) ?? []
      // Threads on other hosts are read at once, all of them under ONE budget
      // (each read has its own link timeout; serial reads once cost 15 s
      // apiece): a host that does not answer in time names the thread as
      // unreachable rather than holding the send.
      const foreignReads = new Map<Attachment, Promise<ForeignThreadRead | null>>()
      if (this.readForeignThread) {
        let timer: NodeJS.Timeout | null = null
        const budget = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), FOREIGN_REFS_BUDGET_MS)
          timer.unref?.()
        })
        for (const ref of threadRefs) {
          if (!ref.environmentId) continue
          foreignReads.set(ref, Promise.race([this.readForeignThread(meta, ref.environmentId, ref.sessionId!).catch(() => null), budget]))
        }
        if (foreignReads.size) await Promise.allSettled([...foreignReads.values()])
        if (timer) clearTimeout(timer)
      }
      for (const ref of threadRefs) {
        const tokens = [`@thread:${ref.sessionId}`, ...(ref.environmentId ? [`@thread:${ref.environmentId}:${ref.sessionId}`] : [])]
        const foreign = (await foreignReads.get(ref)) ?? null
        if (this.closed) return 'failed'
        if (foreign) {
          out = await foreignReference(out, tokens, ref.name, foreign, here?.cwd ?? null)
          continue
        }
        // A sister is no thread a reference or a seed may carry (docs/agents/sister.md).
        const refMeta = this.store.sisterOf(ref.sessionId!) ? null : this.store.getSession(ref.sessionId!)
        if (!refMeta) continue
        // A seed a thread picked (app_start_thread's seedThreadIds) is what the reach rule gives THIS thread, its
        // recipient (work/scope.ts `reach`): its state alone writes nothing and names nothing; a Work thread's words
        // come under the material line. His own attachments keep the owner's rule.
        // A grant for a job on another host is confirmed with that host first (A R9-S2). It asks the links alone, not the
        // wider read rule (`readAnswer`): the starter chose the seed, not this thread.
        const seen = opts?.by?.kind === 'thread' ? await reachConfirmed(this.scopeFacts(), { session: meta }, refMeta, this.linkPull) : 'words'
        if (this.closed) return 'failed'
        if (seen === 'state') {
          out = replaceTokens(out, tokens, SEED_LEFT_OUT)
          continue
        }
        const line = typeof seen === 'object' ? materialLineOf(seen.job) : undefined
        const refProject = refMeta.projectId ? this.store.getProject(refMeta.projectId) : null
        // Words from inside the Work fence are never a file in the checkout (A R9-S3, R10-S3), whoever reads them: the
        // capped digest goes inline, under the line where reach gives one, where no later reader can open it.
        if (here && !fencedSession(refMeta)) {
          const rel = await writeThreadDigest(this, refMeta, here.cwd)
          out = replaceTokens(out, tokens, `@${rel} (thread "${refMeta.title}"${refProject ? ` from project "${refProject.name}"` : ''})`)
        } else {
          // Read from the log's end, never the whole log; the head (notes, outcome) kept whole (A R11-S6).
          const digest = inlineSeedDigest(this, refMeta)
          out = inlineReference(out, tokens, refMeta.title, line ? `${line}\n\n${digest}` : digest)
        }
      }
      this.spans.mark(sessionId, 'prepared')
      // Thread references are resolved above; appshots expand into the plain
      // image + text-file pair every harness understands (the persisted event
      // keeps the appshot itself, so the transcript renders the chip). A
      // capture's small facts file goes into the prompt instead (captureFacts.ts).
      const expanded = attachments ? expandAppshots(attachments, threadFolders(sessionId)) : null
      const sendAttachments = expanded?.attachments
      // A message into a live turn is in it only if the harness says so and the turn is still the one it was sent into.
      const midTurn = status === 'running' || status === 'waiting'
      let inTurn = midTurn && handle === heldAtEntry
      // What counts as told once the harness took it (held lines, reports, a master's news): the send returns only then.
      const receipt = !!notices || carried.length > 0 || !!opts?.receipt
      const steer =
        steerId || opts?.forward || receipt || kickoff || retryStill || opts?.order
          ? { ...(steerId ? { steerId, notInTurn: () => (inTurn = false) } : {}), ...(opts?.forward ? { literal: true } : {}), ...(receipt ? { receipt: true } : {}), ...((kickoff ?? retryStill) ? { still: kickoff && retryStill ? () => retryStill() && kickoff() : (kickoff ?? retryStill) } : {}), ...(opts?.order ? { order: true } : {}) }
          : undefined
      this.spans.handoff(sessionId, !!this.limits && (meta.provider === 'claude' || meta.provider === 'codex'))
      // /compact runs as the command: Claude's CLI reads it leading the
      // message, with any instructions after it; Codex is asked to compact
      // (it takes no instructions). Muse's compaction opens no turn to settle,
      // so it keeps the words as before.
      if (command) out = text.trim()
      // The watchdog's retry is the input the silent turn was handed, as it was prepared.
      if (opts?.prepared) out = text
      // What the watchdog sends again if the turn this send opens comes back silent: the input as handed, kept by the
      // driver only when this send arms its timer (a send into an open turn never touches it).
      const silenceRecord = (): SilenceRetry => ({
        kind: 'message',
        text: out,
        retried: !!opts?.silenceRetry,
        ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}),
        ...(opts?.ask ? { ask: true } : {}),
        ...(opts?.forward ? { forward: true } : {}),
        ...(opts?.by ? { by: opts.by } : {}),
        ...(opts?.order ? { order: true } : {}),
        ...((steerId ?? receiptId) ? { steerId: steerId ?? receiptId } : {}),
        ...(carried.length ? { reports: carried } : {})
      })
      // The home's rules belong only in this delivery. Neither the stored
      // preamble nor the watchdog's retry keeps them. A retry asks again.
      let prompt = out
      // His own plain thread hears them where the job's home answers, and nothing of a home that does not: its turn is
      // the repo's work, and the job's tools refuse by themselves until that home is back.
      const plain = !carriesJob(meta) && plainJobsOf(this.scopeFacts(), meta).some((job) => job.home)
      if ((plain ? !this.plainBlocked(sessionId) && !this.jobWaits?.() : carriesJob(meta)) && !command && this.jobGuidance) {
        prompt = await this.jobGuidance.prepare(sessionId, out, first, plain)
        if (this.closed) return 'failed'
        if (retryStill && !retryStill()) return stoodDown()
      }
      // Keep the checkout and the material rule through a resume or provider compaction.
      // A helper works in the checkouts of the thread it helps: it reads their house rules once, as that thread did.
      const repos = command ? [] : this.reposOpen(sessionId)
      if (repos.length) {
        const own = openedReposOf(meta).length
        const notices = repos.map((repo, i) => {
          const helper = i >= own
          const told = helper && first ? [this.repoFilesOf(meta, repo), opts?.preamble !== false ? this.repoRulesOf(meta, repo, true) : null] : []
          return [repoNotice(repo, meta.scope === 'work', helper), ...told].filter(Boolean).join('\n\n')
        })
        prompt = `${notices.join('\n')}\n\n${prompt}`
      }
      // What each mark of a capture was, under his words; built at each delivery, so a retry carries it once.
      if (expanded?.facts.length) prompt = withCaptureFacts(prompt, expanded.facts)
      const deliver = (h: DriverHandle): Promise<void> => {
        // The driver has the owed brief from here: nothing is owed at a boot.
        if (owedRecord) this.dropKeptOwed(sessionId, text)
        // A native compaction carries the same last check as a send: the release's hold and his halt count since it.
        if (command && meta.provider === 'codex' && h.compact) {
          const guard = kickoff && retryStill ? (): boolean => retryStill() && kickoff() : (kickoff ?? retryStill)
          return h.compact(guard ? { still: guard } : undefined)
        }
        flight.record = silenceRecord()
        this.inFlightOf(sessionId).add(flight)
        return h.send(prompt, sendAttachments, { ...steer, retry: flight.record })
      }
      // Kept before the harness has it: a Stop while the send is in flight finds it.
      if (steerId && !this.steerWords.has(steerId))
        this.steerWords.set(steerId, { sessionId, text, by: opts?.by ?? APP_WROTE, ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}), ...(opts?.ask ? { ask: true } : {}), ...(opts?.forward ? { forward: true } : {}), ...(opts?.order ? { order: true } : {}), ...(opts?.orderId ? { orderId: opts.orderId } : {}) })
      try {
        await deliver(handle)
        delivered = true
        if (discharges) this.store.setOwesFirst(sessionId, false)
        if (this.closed) return 'sent'
        this.spans.mark(sessionId, 'delivered')
        inTurn = inTurn && this.steerEra.get(sessionId) === enteredTurn && !this.isTreePaused(sessionId)
        // A steer that did not enter the live turn it was meant for (it opened a turn, missed one, he paused the
        // thread, or its harness was replaced) is read at a turn's first output, and no question is its to settle.
        if (steerId) this.stampSteer(sessionId, steerId, 'sent', { fallback: !handle.confirmsSteers || !inTurn, carried: !!handle.carriesSteers && inTurn })
        // A steer the live turn took, by either path (here Send now, a file steer): the call it waits behind moves aside,
        // bound to the handle that took it, as `steerLive` does.
        if (steerId && inTurn && opts?.steer) {
          const taken = this.steersTaken.get(handle) ?? new Set<string>()
          this.steersTaken.set(handle, taken.add(steerId))
          this.armSteerMove(sessionId)
        }
        // His message is in the open turn: a question card open over it would hold it unread.
        if (steerId && inTurn && this.hisSteers.has(steerId)) this.pointOpenCards(sessionId, steerId)
        // A message into a live turn is a steer: a wait_for_agent in flight
        // there returns on it (orchestration.ts), whoever sent it.
        if (status === 'running' || status === 'starting' || status === 'waiting') this.resolveSteerWaiters(sessionId, text, opts?.ask, from, !!opts?.order)
      } catch (err) {
        if (this.closed) return 'failed'
        // The watchdog took this send over before closing its harness: the rejection is that close's, and the retry it
        // queued (or its give-up) is the send's outcome. Nothing goes back on the queue, and the drain this send held
        // lets the retry go.
        if (flight.claimed) {
          this.spans.drop(sessionId)
          setTimeout(() => {
            if (!this.closed) this.drainIfSettled(sessionId, false)
          }, 0)
          return 'sent'
        }
        // A board order the harness may have taken (a lost reply, a closed connection) ends at its receipt: never put back
        // on the queue, never handed to a fresh harness. Only a definite refusal moves it on.
        if (opts?.order && err instanceof SteerUncertain) return uncertain()
        if (err instanceof SendStoodDown) return stoodDown()
        // A steer at a provider that can't take mid-turn input (cursor's
        // process-per-turn) front-queues instead of erroring the composer.
        if (err instanceof Error && err.message.includes('still running')) {
          this.spans.drop(sessionId)
          if (handing) handing.back()
          else this.queueAdd(sessionId, text, retry, true)
          if (steerId) this.stampSteer(sessionId, steerId, 'queued')
          return 'queued'
        }
        // The handle's harness is gone (watchdog recovery, stream death) —
        // boot a fresh one and deliver there; resume keeps the conversation.
        if (err instanceof Error && err.message.includes('harness gone')) {
          await this.dropHandle(sessionId)
          // Nor a replacement: an Archive or Delete since the release took it leaves it unsent.
          if (handing && !handing.holds()) return heldBack()
          const fresh = await this.handleFor(sessionId).catch((e: unknown) => {
            if (e instanceof BootStopped) return null
            // A replacement that fails after his Pause or Stop leaves as one his Stop reached (the stand-down below).
            if (retryStill && !retryStill()) return null
            throw e
          })
          if (!fresh) {
            // His Stop or an Archive during the replacement's boot: a guarded send leaves as the first boot's does.
            if (retryStill) return stoodDown()
            this.spans.drop(sessionId)
            if (steerId) this.stampSteer(sessionId, steerId, 'failed', { reason: 'the thread was stopped before its harness started' })
            return 'failed'
          }
          try {
            await deliver(fresh)
          } catch (error) {
            if (error instanceof SendStoodDown) return stoodDown()
            // The replacement's handoff is the order's one route as the first was: an uncertain reply ends it there too.
            if (opts?.order && error instanceof SteerUncertain) return uncertain()
            throw error
          }
          delivered = true
          if (discharges) this.store.setOwesFirst(sessionId, false)
          if (this.closed) return 'sent'
          this.spans.mark(sessionId, 'delivered')
          // A fresh harness's own opening message: read at its first output, and no question is its to settle.
          if (steerId) this.stampSteer(sessionId, steerId, 'sent', { fallback: true })
          return 'sent'
        }
        // A send whose halt check has failed leaves through the stand-down, whatever error it met (a refusal after his Stop).
        if (retryStill && !retryStill()) return stoodDown()
        this.spans.drop(sessionId)
        throw err
      }
    } finally {
      // The adopted thread's batch block was read: a send that failed owes it still.
      if (delivered && adopted) this.store.setSetting(BATCH_OWED_PREFIX + sessionId, null)
      this.inFlightDone(sessionId, flight)
      // Reports the harness took leave the disk even when the registry closes meanwhile: a restart must not send them twice.
      // A send the watchdog took over leaves its reports to the watchdog (recoverSilence).
      if (delivered) {
        this.sentReports(sessionId, carried)
        newsHeard()
      } else if (!this.closed && !flight.claimed) this.parkReports(sessionId, carried)
    }
    return 'sent'
  }

  /** The project preamble a thread's first message carries (projectPreamble.ts); a Work thread's opens with the Work preamble, whatever else applies. */
  private firstStamp(meta: SessionMeta, text: string, opts?: { remoteRules?: string; preamble?: boolean; standing?: EffectiveRules; successor?: string }): PreambleStamp | null {
    return decidePreamble({
      store: this.store,
      // An untitled thread is about to take its title from the first line.
      session: isPlaceholderTitle(meta) ? { ...meta, title: '' } : meta,
      text,
      optOut: opts?.preamble === false,
      work: this.workPreambleOf(meta),
      workspaceProjectRules: row => opts?.remoteRules ?? this.workspaceProject?.(row, meta)?.rules,
      // A thread of a master's batch reads the master's standing rules after the project's (masterRules.ts).
      master: this.masterRules.blockFor(meta, opts?.standing),
      // A successor master reads who it follows and where that one's transcript is (masterSuccessor.ts).
      successor: opts?.successor ?? null
    })
  }

  /** A successor master's first message: the old master's seed and block, read once (masterSuccessor.ts successorAtFirst). */
  private takeSuccessor(sessionId: string): ReturnType<typeof successorAtFirst> {
    return successorAtFirst(this.successorDeps(), sessionId)
  }

  /** The old master archived once its successor's first message is on record, when its batch has closed; one that
   *  started its own successor is archived when the turn that asked ends (HANDOVER_PREFIX, the status hook). */
  private archiveFollowed(sessionId: string, successor: ReturnType<typeof successorAtFirst>): void {
    if (!successor) return
    // On record with the first row: the pick is spent, and the archive is kept until it ran (boot finishes a cut one).
    successorStored(this.successorDeps(), sessionId, successor)
    const id = successor.archive
    if (id) this.archiveOld(id)
  }

  private archiveOld(id: string): void {
    // Keep the reason even after spending the pending archive on success.
    this.store.setSetting(HANDED_OVER + id, '1')
    void this.flipArchive(id, true).then(
      () => this.store.setSetting(ARCHIVE_PREFIX + id, null),
      (err: unknown) => console.error(`[successor] archive of ${id} failed:`, err)
    )
  }

  /** Boot: an old master whose archive a restart cut is archived now, if its batch may still close; else it stays. */
  finishFollowedArchives(): void {
    // A pick whose first row reached the disk just before the restart: spent now, its archive owed.
    for (const key of this.store.settingsWithPrefix(SUCCESSOR_PREFIX).keys()) {
      const id = key.slice(SUCCESSOR_PREFIX.length)
      if (!this.store.hasUserText(id)) continue
      const taken = successorAtFirst(this.successorDeps(), id)
      if (taken) successorStored(this.successorDeps(), id, taken)
      else this.store.setSetting(key, null)
    }
    // A master that handed over and was at rest when the host went down is archived as its settle would have; one
    // with work again keeps the mark for the settle that ends it.
    for (const [key, successorId] of this.store.settingsWithPrefix(HANDOVER_PREFIX)) {
      const id = key.slice(HANDOVER_PREFIX.length)
      const old = this.store.getSession(id)
      if (!old || old.archived) this.store.setSetting(key, null)
      else if (old.status === 'idle' && successorArchiveDue(this.successorDeps(), id)) {
        this.store.setSetting(ARCHIVE_PREFIX + id, successorId)
        this.store.setSetting(key, null)
      }
    }
    for (const key of this.store.settingsWithPrefix(ARCHIVE_PREFIX).keys()) {
      const id = key.slice(ARCHIVE_PREFIX.length)
      if (successorArchiveDue(this.successorDeps(), id)) this.archiveOld(id)
      else this.store.setSetting(key, null)
    }
  }

  /** What "New master from this…" reads and writes (masterSuccessor.ts). */
  successorDeps(): SuccessorDeps {
    return {
      getSession: (id) => this.store.getSession(id),
      getProject: (id) => this.store.getProject(id),
      sameJob: (a, b) => sameJob(this.scopeFacts(), a, b),
      listProjects: () => this.store.listProjects(),
      createProject: (workspaceId, name, mode) => this.createProject(workspaceId, name, mode),
      batchRules: (id) => {
        const b = batches()
        return b ? { rules: b.rules(id), stated: b.stated(id) } : null
      },
      setBatchRules: (id, rules) => void batches()?.setRules(id, rules, 'person'),
      // A red end step is unfinished: the failed gate stays in view under its master.
      batchOpen: (id) => batches()?.unfinished(id) ?? false,
      hasNotes: (id) => !!this.notes.read(id).text.trim(),
      setArchived: (id, archived) => this.setArchived(id, archived),
      getSetting: (key) => this.store.getSetting(key),
      setSetting: (key, value) => this.store.setSetting(key, value)
    }
  }

  /** What the Work modules add to the preamble of a thread that carries a job, in module order; set by Work (work/threads.ts). Unset, the fixed head stands alone. */
  remoteProjectRules?: (row: ProjectMeta, session: SessionMeta) => Promise<string | undefined> | undefined
  workspaceProject?: (row: ProjectMeta, session?: SessionMeta) => { fromJob?: { host: string; workspaceId: string }; rules: string } | undefined
  /** The ship steps of the workspace project a row files under, read on the job's home (work/projects/filing.ts `shipOf`). */
  workspaceShip?: (row: ProjectMeta, session?: SessionMeta) => ProjectShip | null
  workPreambleParts: ((session: SessionMeta) => string[]) | null = null

  /** A Work thread's preamble (work/preamble.ts): the fixed head for its workspace, then the modules' parts. Null for a code thread. */
  private workPreambleOf(meta: SessionMeta): string | null {
    // A marked code thread opens with the link's head (work/preamble.ts linkPreambleHead), whatever else applies.
    if (marked(meta)) {
      const starter = [meta.startedBy, meta.parentId].map((id) => (id ? this.store.getSession(id) : null)).find((s) => !!s)
      const folder = this.plainFolderOf(meta.id)
      const head = linkPreambleHead({ ...(projectThread(meta) ? { projectFolder: meta.cwd } : {}), ...(folder ? { inFolder: folderHead(repoFolderNow(folder, this.scopeFacts())) } : {}), job: linkedWorkspaceName(this.scopeFacts(), meta.linkFrom!, 'work'), starter: starter?.title ?? null, owner: this.store.getSetting(WORK_OWNER_NAME_SETTING), fromThread: !!(meta.startedBy || meta.parentId) })
      // The job's house rules and the lines about its tools, for the thread that holds those tools (none once its link is gone).
      return [head, ...(projectThread(meta) ? this.workPartsOf(meta) : [])].join('\n\n')
    }
    if (sessionScopeOf(meta) !== 'work') {
      // His own plain thread in a repo he linked to a job, or to several, has their things (work/scope.ts `plainJobsOf`):
      // it is told so, whose word counts, and each job's house rules and tool lines, as a thread of the job is.
      // One whose job's home could not be asked is told that instead (`sayPlainBlock`), and this once it answers.
      const jobs = plainJobsOf(this.scopeFacts(), meta)
      return jobs.length && !this.plainBlocked(meta.id) ? [plainJobHead({ jobs: jobs.map((job) => job.name), owner: this.store.getSetting(WORK_OWNER_NAME_SETTING) }), ...this.workPartsOf(meta)].join('\n\n') : null
    }
    // A thread with no Work home (work/scope.ts) is told it is outside every workspace: it has no job's accounts.
    const home = workHomeOfSession(this.scopeFacts(), meta)
    const workspace = typeof home === 'string' ? null : home
    const from =
      this.farWorkStarted.has(meta.id) ||
      [meta.parentId, meta.startedBy].some((id) => {
        const s = id ? this.store.getSession(id) : null
        return !!s && sessionScopeOf(s) === 'work'
      })
    // A code thread started it across a link: its first paragraph says so (docs/agents/workspace-links.md).
    const fromCode = meta.linkFrom?.by === 'thread' ? linkedWorkspaceName(this.scopeFacts(), meta.linkFrom, 'code') : null
    return workPreamble({ workspace: workspace?.name ?? null, sector: workspace?.sector ?? null, child: from || !!fromCode, owner: this.store.getSetting(WORK_OWNER_NAME_SETTING), folder: shellStartsElsewhere(meta.provider) ? meta.cwd : null, ...(fromCode ? { fromCode } : {}) }, this.workPartsOf(meta))
  }

  /** What the Work modules add to the preamble of a thread that carries a job (`workPreambleParts`); a fault leaves the head alone. */
  private workPartsOf(meta: SessionMeta): string[] {
    try {
      return this.workPreambleParts?.(meta) ?? []
    } catch (err) {
      console.error(`[work] ${meta.id}: the modules' preamble parts failed; the fixed head goes alone:`, err)
      return []
    }
  }

  /** The person's message as its user row. `stamp` is undefined for a
   *  later message; for the first (null when no preamble applies) the row
   *  is on disk at once, not on the next batch flush, so a host that dies
   *  right after a start never comes back with a titled thread and no
   *  rows (one write per thread, never per append), and an untitled
   *  thread takes its name from it. */
  private storeUserRow(
    sessionId: string,
    meta: SessionMeta,
    text: string,
    stamp: PreambleStamp | null | undefined,
    opts: { attachments?: Attachment[]; newPass?: boolean; steerId?: string; ask?: boolean; order?: boolean; orderId?: string; by?: UserTextBy; forward?: boolean; submittedAt?: number; goMark?: string } | undefined,
    onStored?: () => void,
    /** A write that goes in the first row's own transaction (`SendArgs.owed`'s record). */
    within?: () => void
  ): void {
    // Whether a turn was already at work as this row lands: read before the row, which may start one.
    const midTurn = isWorking(this.store.getSession(sessionId)?.status)
    // Stamp the run settings that will execute this message (the board's
    // pass history reads them off the round's opening event) and whether
    // this send opens a NEW pass (the pass button) or continues the
    // current one (typed under the banner).
    this.append(sessionId, {
      type: 'user-text',
      text,
      attachments: opts?.attachments?.length ? opts.attachments : undefined,
      ...(stamp ? { preamble: stamp } : {}),
      model: meta.model,
      reasoning: meta.reasoning,
      context1m: meta.context1m,
      fast: meta.fast,
      ultrafast: meta.ultrafast,
      newPass: opts?.newPass === true,
      ...(opts?.steerId ? { steerId: opts.steerId } : {}),
      ...(opts?.ask ? { ask: true } : {}),
      by: opts?.by ?? APP_WROTE,
      ...(opts?.forward ? { forward: true } : {}),
      ...(opts?.submittedAt !== undefined ? { submittedAt: opts.submittedAt } : {}),
      ...(opts?.order ? { order: true, ...(opts.orderId ? { orderId: opts.orderId } : {}) } : {})
    })
    // An Ask is a question of his own and a board order is never an answer: neither settles a card (pointAtSteer).
    if (opts?.steerId && !opts.ask && !opts.order && turnByOf(opts.by) === 'person') this.hisSteers.add(opts.steerId)
    // His own words are on this thread's record, by whatever road they came (a send, a queued message going, a
    // forward, a board order): told to whoever keeps a thing his next message ends (a run plan's go, runPlan/).
    if (opts?.by && writtenByOwner(opts.by)) for (const heard of this.hisTextListeners) heard(sessionId, { text, midTurn, ...(opts.goMark ? { mark: opts.goMark } : {}) })
    if (stamp === undefined) return
    const committed = this.store.flushEvents(within)
    // A first row whose transaction rolled back (its companion write failed) is no stored brief: nothing after it goes,
    // and the send fails as one refused before its row (a kept far start is refused with this reason).
    if (within && !committed) throw new Error('the first message could not be stored on this host; nothing was sent')
    onStored?.()
    // Cursor-style: an untitled thread takes its name from the first
    // message right away; a generated title replaces the raw slice once
    // the first turn completes (maybeRetitle).
    if (isPlaceholderTitle(meta)) {
      // His own first words: a message that opens with what it is about (a chip's line) is not named by that line.
      const title = titleSeed(text).slice(0, 60)
      if (title) {
        const next = this.store.updateSession(sessionId, { title })
        if (next) this.notifyMeta(next)
        this.pendingTitles.set(sessionId, { placeholder: title, text })
      }
    }
  }

  /** `person`: his own Stop (the composer's, a menu's, the phone's), the
   *  one that answers a held steer; archive, delete and supervision stop
   *  outright. */
  async interrupt(sessionId: string, opts: { person?: boolean } = {}): Promise<void> {
    if (this.closed) return
    // Stopped by hand: the host resumes it no more, and a continue of it that is booting or queued sends nothing.
    this.noteHalt([sessionId])
    this.resumer.halted([sessionId])
    // A kickoff in flight before its dispatch: this Stop, counted once above, waits for that kickoff's stand-down (it
    // reads this count), then acts on the row it left. Past its dispatch the Stop interrupts the turn it opened at once.
    const flight = this.kickoffs.get(sessionId)
    if (flight && !flight.dispatched) {
      this.recordStop(sessionId)
      // His Stop is on disk with the owed start before anything settles, so a restart first finishes it.
      // Saved with whether a teardown (Archive, Delete) sent it: such a Stop never promotes the words behind it.
      const owedNow = this.store.owedStart(sessionId)
      if (owedNow) this.store.putOwedStart(sessionId, { ...owedNow, state: 'stopped', input: { ...owedNow.input, teardown: this.tornDown(sessionId) } })
      await flight.done
      if (this.closed) return
    }
    const meta = this.store.getSession(sessionId)
    // Queued: it holds no turn, so a Stop takes it out of the queue, the
    // fleet's Remove from queue. Writing idle here once released its stored
    // first message past `after` and the cap: the Stop started it.
    if (meta?.status === 'queued') {
      this.leaveQueue(sessionId)
      return
    }
    // Paused as a queued row (its kickoff never went): a Stop is Remove from queue.
    if (meta?.status === 'paused' && this.store.pauseRecord(sessionId)?.was === 'queued') {
      this.unpauseQueued(sessionId)
      this.leaveQueue(sessionId)
      return
    }
    if (meta?.status === 'paused') {
      // The pause cut the turn off and its row was dropped (paused takes
      // no error row), so the Stop writes the row a Stop on a running turn
      // gets: the turn closes Stopped, never "Worked for", and a batch
      // child blocks as "was stopped". The row leaves paused first.
      this.recordStop(sessionId)
      this.stopping.add(sessionId)
      const next = this.store.updateSession(sessionId, {
        status: 'idle',
        busySince: null,
        pausedAt: null,
        frozenActiveElapsed: null
      })
      this.store.putPauseRecord(sessionId, null)
      this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
      this.appendStatus(sessionId, 'idle')
      if (next) this.notifyMeta(next)
      await this.dropHandle(sessionId)
      return
    }
    // Watching: the harness is idle behind its background tasks, so there
    // is no turn to interrupt. Stop means drop the process, tasks and all;
    // dropHandle settles the row idle, and a master's open batch does not
    // rewrite it to watching until its next turn.
    if (meta?.status === 'watching') {
      this.recordStop(sessionId)
      this.stopWatching.add(sessionId)
      // A master's watching Stop writes the stopped row his Stop on a turn gets: the stop mark on disk holds its report
      // wakes until his next message, across a restart too (R3-O1).
      if (this.isMaster(sessionId)) this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
      await this.dropHandle(sessionId)
      return
    }
    const handle = this.handles.get(sessionId)
    if (handle && !opts.person) {
      this.recordStop(sessionId)
      this.stopping.add(sessionId)
      if (!handle.interruptHeld) {
        handle.interrupt()
        return
      }
      // Stopped outright: a steer waiting in the harness must not start a turn after the stop. It is said, not sent.
      // Never waited on: archive and delete go on whether the harness answers or not.
      void handle.interruptHeld().then(
        (cancelled) => {
          if (this.closed) return
          for (const id of cancelled) {
            // One the teardown already said is not said twice.
            if (this.steers.get(sessionId)?.get(id)?.state === 'sent') this.stampSteer(sessionId, id, 'failed', { reason: 'the thread was stopped before it read this' })
          }
        },
        () => {}
      )
      return
    }
    if (handle) {
      // One Stop is one Stop: a press while the stop is still ending, or
      // just after it settled into the turn that answers his steer, would
      // land on that turn and kill it with no output.
      const now = Date.now()
      const pressedAt = this.stopPressedAt.get(sessionId)
      const settledAt = this.stopSettledAt.get(sessionId)
      if (isStopEcho(now, { stopping: this.stopping.has(sessionId), pressedAt, settledAt })) return
      this.stopPressedAt.set(sessionId, now)
      this.stopSettledAt.delete(sessionId)
      this.stopping.add(sessionId)
      const held = this.heldSteers(sessionId)
      const outputs = this.outputs.get(sessionId) ?? 0
      const unanswered = held.filter((s) => s.state === 'sent' || s.seenAt === outputs)
      const unread = held.filter((s) => s.state === 'sent')
      // "Answer me now" holds for one press of this turn: one that let the model answer, or moved a command aside
      // for it. The next deliberate press stops, whatever the steer's state by then.
      const pressedBefore = this.letAnswer.delete(sessionId)
      // Read and not yet answered: the model is answering it now. A press once it has said something stops.
      if (unanswered.length && !unread.length && !pressedBefore) {
        this.letAnswer.add(sessionId)
        this.stopping.delete(sessionId)
        return
      }
      // He stops this turn: the decision is on disk before any wait below, so a restart before the settle finds it.
      this.recordStop(sessionId)
      const answers = unread.length > 0 && !!handle.interruptHeld
      // A steer waits: the harness drops it with the turn, and the host
      // sends it again as a fresh turn once the stop settles. Nothing else
      // in the queue goes ahead of it while the receipt is on its way.
      if (answers) this.awaitingReceipt.add(sessionId)
      const turn = this.steerEra.get(sessionId)
      const kept = unread.length && !pressedBefore ? await this.keepRunningForSteer(sessionId, unread, handle) : false
      // The move answered after another turn began (on this handle or a new one), or a later press took over: this
      // Stop acts on nothing more, and only its own pending state is cleared. A turn that only settled meanwhile is
      // still this press's: its unread steers are cancelled and answered as before.
      const ours = this.stopPressedAt.get(sessionId) === now
      if (!ours || this.steerEra.get(sessionId) !== turn || this.handles.get(sessionId) !== handle) {
        if (ours) {
          this.awaitingReceipt.delete(sessionId)
          this.stopping.delete(sessionId)
          this.drainIfSettled(sessionId, false)
        }
        return
      }
      if (kept === true) {
        this.awaitingReceipt.delete(sessionId)
        this.stopping.delete(sessionId)
        // The turn goes on to answer his steer: this press stopped nothing.
        this.permitAfterStop(sessionId)
        this.letAnswer.add(sessionId)
        // The turn may have settled meanwhile, its drain held for the receipt: it moves now.
        this.drainIfSettled(sessionId, false)
        return
      }
      // The harness never answered the move: every steer unread now, a later one too, goes with the turn.
      await this.stopHeld(sessionId, handle, kept === 'unanswered' ? this.heldSteers(sessionId).filter((s) => s.state === 'sent') : unread)
      return
    }
    // The harness is still booting (an eager boot, a send's, a Continue's):
    // there is nothing to interrupt yet, so the stop waits for the handle,
    // which handleFor then puts down instead of handing over.
    if (this.starting.has(sessionId)) {
      this.recordStop(sessionId)
      this.stopBooting.add(sessionId)
      return
    }
    // No live harness (crashed, disposed, or the app restarted) — nothing is
    // actually running, whatever the persisted status says. Stop must still
    // work: clear the stale status so the UI settles. A question kept open
    // across a restart is dismissed by it, as a live one is.
    // A thread resting on a failure the host would resume (a usage limit, a cut turn): his Stop there is the same durable
    // decision, so neither the limit resumer nor a restart takes it up again (R4 walk).
    if (meta && (meta.status === 'error' || this.storedContinuableError(sessionId))) this.recordStop(sessionId)
    if (meta && meta.status !== 'idle' && meta.status !== 'error') {
      this.recordStop(sessionId)
      if (meta.status === 'waiting') {
        for (const req of this.openQuestions(sessionId)) this.append(sessionId, { type: 'question-resolved', requestId: req.requestId, answers: null })
      }
      this.append(sessionId, { type: 'status', status: 'idle' })
    }
  }

  /** A completed, unbuilt plan's file as it reads now; undefined for any other thread. */
  private planText(sessionId: string): string | null | undefined {
    const meta = this.row(sessionId)
    if (!meta?.planPath || !meta.planCompletedAt || meta.implementationId || meta.threadType !== 'planning') return undefined
    try {
      return readFileSync(resolvePath(meta.cwd, meta.planPath), 'utf8')
    } catch {
      return null
    }
  }

  /** The plan's file as a turn starts (or as plan_complete stamps it in the turn). */
  private snapshotPlan(sessionId: string): void {
    const text = this.planText(sessionId)
    if (text === undefined) this.planAtTurnStart.delete(sessionId)
    else this.planAtTurnStart.set(sessionId, text)
  }

  /** A turn ended: a completed plan whose file it changed is open again until plan_complete is called anew (one whose
   *  build started keeps its mark, planFlow.ts reopenPlan). */
  private reopenIfPlanChanged(sessionId: string): void {
    if (!this.planAtTurnStart.has(sessionId)) return
    const before = this.planAtTurnStart.get(sessionId)
    this.planAtTurnStart.delete(sessionId)
    const now = this.planText(sessionId)
    const meta = this.row(sessionId)
    if (now !== undefined && now !== before && meta) reopenPlan(this.planFlow(), meta)
  }

  /** The person's steers the open turn holds: sent and not read, or read with their words still kept. */
  private heldSteers(sessionId: string): HeldSteer[] {
    const out: HeldSteer[] = []
    for (const [id, words] of this.steerWords) {
      if (words.sessionId !== sessionId) continue
      // No stamp yet: handed to the harness and on its way, so as good as sent.
      const state = this.steers.get(sessionId)?.get(id)?.state ?? 'sent'
      if (state === 'sent' || state === 'received')
        out.push({ id, state, text: words.text, by: words.by, attachments: words.attachments, seenAt: words.seenAt, ...(words.ask ? { ask: true } : {}), ...(words.forward ? { forward: true } : {}), ...(words.order ? { order: true } : {}), ...(words.orderId ? { orderId: words.orderId } : {}) })
    }
    return out
  }

  /** Stop with a steer waiting means "answer me now": the running shell
   *  command or subagent moves to the background (backgroundRunning, floor
   *  0) and the model reads the steer at once; true when one moved. With
   *  nothing to move, the Stop ends the turn and the steer goes again after
   *  it (answerAfterStop). */
  private async keepRunningForSteer(sessionId: string, unread: HeldSteer[], handle: DriverHandle): Promise<boolean | 'unanswered'> {
    if (!handle.backgroundCall) return false
    // A command too young for the harness to list as a task (claude: about 3 s in): the steer's own timer moves it at the floor.
    const wait = this.callsInFlight.nextDue(sessionId, Date.now())
    if (wait !== null && wait > 0) {
      const calls = this.callsInFlight.openIds(sessionId)
      this.armSteerMove(sessionId)
      if (this.steerMoveTimers.has(sessionId)) {
        // The harness may still refuse that move: then the call runs on, the steer unread, and the Stop is carried out.
        const check = setTimeout(() => {
          // A later press already stopped the turn (or a new turn began): that press decided, never this one again.
          if (this.closed || this.handles.get(sessionId) !== handle || !this.letAnswer.has(sessionId)) return
          const stillOpen = this.callsInFlight.openIds(sessionId).some((c) => calls.includes(c))
          const stillUnread = unread.some((s) => this.steers.get(sessionId)?.get(s.id)?.state === 'sent')
          if (!stillOpen || !stillUnread) return
          // Carried out directly, never through another move request: one that never answers must not hold the Stop.
          this.stopping.add(sessionId)
          this.letAnswer.delete(sessionId)
          // Every steer unread now, a later one too: the harness drops them all with the turn.
          const left = this.heldSteers(sessionId).filter((s) => s.state === 'sent')
          void this.stopHeld(sessionId, handle, left).catch(() => {})
        }, wait + MOVE_CHECK_MS)
        check.unref?.()
        return true
      }
    }
    // A call already asked (a steer's own move in flight) shares that request: bounded as the younger call's timer
    // is, so a harness that never answers it never holds the Stop.
    const turn = this.steerEra.get(sessionId)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), MOVE_CHECK_MS)
      timer.unref?.()
    })
    const moved = await Promise.race([this.backgroundRunning(sessionId, { floorMs: 0, again: true }), late])
    clearTimeout(timer)
    if (moved !== 'late') return moved.length > 0
    // The same turn, its steers still unread: the Stop is carried out. One read meanwhile is answered as it is.
    if (this.closed || this.handles.get(sessionId) !== handle || this.steerEra.get(sessionId) !== turn) return true
    return unread.some((s) => this.steers.get(sessionId)?.get(s.id)?.state === 'sent') ? 'unanswered' : true
  }

  /** The Stop itself: with steers unread, the harness drops them with the
   *  turn (interruptHeld) and the host sends them again once its receipt
   *  lands; the queue waits 5 s at most for it, and a later one is still
   *  applied. Otherwise a plain interrupt. */
  private async stopHeld(sessionId: string, handle: DriverHandle, unread: HeldSteer[]): Promise<void> {
    if (!unread.length || !handle.interruptHeld) {
      this.awaitingReceipt.delete(sessionId)
      handle.interrupt()
      // A harness with no cancel receipt (Codex, Muse) says nothing of a steer it held unread: it is said not
      // delivered, never left at Sent for some later turn to mark read. The harness's own word that the model read
      // it after all still stamps it received.
      for (const s of unread) this.stampSteer(sessionId, s.id, 'failed', { reason: 'the turn was stopped before it read this' })
      return
    }
    // Until its receipt is applied, a steer waits on it: no other turn's first output stamps it read.
    for (const s of unread) this.receiptSteers.set(s.id, (this.receiptSteers.get(s.id) ?? 0) + 1)
    this.awaitingReceipt.add(sessionId)
    // A request that failed is no receipt: only a steer the harness says it cancelled goes again, never one it may
    // still hold or have read. The rest are said not delivered (applyReceipt 'unknown'); the harness's own word that
    // the model read one still stamps it Received.
    const receipt = handle.interruptHeld().catch((): 'unknown' => 'unknown')
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), RECEIPT_WAIT_MS))
    const cancelled = await Promise.race([receipt, timeout])
    this.awaitingReceipt.delete(sessionId)
    if (cancelled) this.applyReceipt(sessionId, unread, cancelled)
    else {
      this.drainIfSettled(sessionId, false)
      void receipt.then((late) => this.applyReceipt(sessionId, unread, late))
    }
    this.retireStoppedWatch(sessionId)
  }

  /** A stopped master the driver left watching, its harness kept for a steer's cancel receipt (R4-S1): the receipt has
   *  had its bounded wait, so the harness goes now, unless a steer it cancelled is being sent again on it. */
  private retireStoppedWatch(sessionId: string): void {
    if (!this.retireAfterReceipt.delete(sessionId) || this.closed) return
    if (this.handing.has(sessionId) || this.draining.has(sessionId) || (this.queues.get(sessionId)?.length ?? 0) > 0) return
    if (this.store.getSession(sessionId)?.status === 'idle') void this.dropHandle(sessionId)
  }

  /** A Stop's receipt landed: the cancelled steers go back (never onto an
   *  archived thread), and if the stop already settled the queue moves. */
  private applyReceipt(sessionId: string, unread: HeldSteer[], receipt: readonly string[] | 'unknown'): void {
    if (this.closed) return
    const cancelled = receipt === 'unknown' ? [] : receipt
    if (receipt === 'unknown') {
      for (const s of unread) if (this.steers.get(sessionId)?.get(s.id)?.state === 'sent') this.stampSteer(sessionId, s.id, 'failed', { reason: 'the turn was stopped before it read this' })
    }
    const meta = this.store.getSession(sessionId)
    // Each cancelled steer goes back once, whatever later receipts list again.
    const fresh = (id: string): boolean => !this.replayed.has(id) && (this.steers.get(sessionId)?.get(id)?.state ?? 'sent') === 'sent'
    const answered = meta && !meta.archived ? steersToAnswer(unread, cancelled).filter((s) => fresh(s.id)) : []
    for (const s of unread) {
      const left = (this.receiptSteers.get(s.id) ?? 1) - 1
      if (left > 0) this.receiptSteers.set(s.id, left)
      else this.receiptSteers.delete(s.id)
    }
    for (const s of answered) this.replayed.add(s.id)
    // A steer already sent again once that the harness says it cancelled again ends there: never a second replay, and
    // never left at Sent for some later output to mark read.
    const gone = new Set(cancelled)
    for (const s of unread) {
      if (gone.has(s.id) && this.replayed.has(s.id) && !answered.includes(s) && this.steers.get(sessionId)?.get(s.id)?.state === 'sent')
        this.stampSteer(sessionId, s.id, 'failed', { reason: 'the turn was stopped before it read this' })
    }
    // The host never sends a board order again: one the harness cancelled at his Stop ends not delivered.
    for (const s of answered) if (s.order) this.stampSteer(sessionId, s.id, 'failed', { reason: 'the turn was stopped before it read this' })
    const again = answered.filter((s) => !s.order)
    this.answerAfterStop(sessionId, again)
    this.drainIfSettled(sessionId, again.length > 0)
  }

  /** The stop settled first (idle, watching, or an error when the stream threw and steers wait): what waits goes now. */
  private drainIfSettled(sessionId: string, answered: boolean): void {
    const status = this.store.getSession(sessionId)?.status
    const settled = status === 'idle' || status === 'watching' || (status === 'error' && answered)
    if (settled && !this.isTreePaused(sessionId)) this.drainQueue(sessionId)
  }

  /** The steers a Stop cancelled in the harness go to the front of the
   *  queue, their user rows already written: the stop's settle sends the
   *  first as a fresh turn, so one answer and no resend from him. */
  private answerAfterStop(sessionId: string, steers: HeldSteer[]): void {
    if (!steers.length) return
    // A press just after the stop settles is aimed at the stopped turn, not this one (isStopEcho).
    if (this.stopping.has(sessionId)) this.stopAnswered.add(sessionId)
    else this.stopSettledAt.set(sessionId, Date.now())
    this.requeueSteers(sessionId, steers)
  }

  /** Steers that will never be read where they were sent go to the front of the queue as they were, their rows
   *  already written: the next settle sends the first as a turn of its own. */
  private requeueSteers(sessionId: string, steers: HeldSteer[]): void {
    const items = steers.map(
      (s): QueuedMessage => ({
        id: nanoid(10),
        text: s.text,
        ts: Date.now(),
        echoed: { first: false },
        steerId: s.id,
        ...(s.by ? { by: s.by } : {}),
        ...(s.attachments?.length ? { attachments: s.attachments } : {}),
        // An older client's Ask stays a question, a forward stays data, on its way again.
        ...(s.ask ? { ask: true } : {}),
        ...(s.forward ? { forward: true } : {}),
        // A board order sent again is still an order: never a card's answer.
        ...(s.order ? { order: true } : {}),
        ...(s.orderId ? { orderId: s.orderId } : {})
      })
    )
    this.queues.set(sessionId, [...items, ...(this.queues.get(sessionId) ?? [])])
    this.notifyQueue(sessionId)
    for (const s of steers) this.stampSteer(sessionId, s.id, 'queued')
  }

  /** A queued thread leaves the queue unstarted: archived, as the fleet's
   *  Remove from queue does, its stored message kept for a restore. Never
   *  through setArchived, whose tree stop would come back here. */
  private leaveQueue(sessionId: string): void {
    // The owed start is cancelled with its row, never deleted: his Restore revives that same record.
    if (this.store.owedStart(sessionId)) this.store.setOwedState(sessionId, 'cancelled')
    const next = this.store.updateSession(sessionId, { archived: true })
    if (next) this.notifyMeta(next)
    this.coldMover?.kick()
  }

  /** A row paused as a queued row back to queued, for Remove from queue (`leaveQueue` follows). */
  private unpauseQueued(sessionId: string): void {
    this.store.putPauseRecord(sessionId, null)
    this.appendStatus(sessionId, 'queued')
    const next = this.store.updateSession(sessionId, { status: 'queued', busySince: null, pausedAt: null, frozenActiveElapsed: null })
    if (next) this.notifyMeta(next)
  }

  /** A Stop he confirmed as "remove from the queue" (`session.batch`'s `unqueue`): the thread leaves the
   *  queue only while it is still queued with no start in flight, judged and done in this one synchronous
   *  step. One whose start is claimed (`kickoffs`: it still reads queued) or that has started is left
   *  as it is and the call throws why, where a plain Stop would interrupt the turn it is becoming. */
  private leaveQueueOnly(sessionId: string): void {
    const meta = this.store.getSession(sessionId)
    // A row paused as a queued row (its kickoff never went) is still queued: the Remove cancels its owed start.
    const pausedQueued = meta?.status === 'paused' && this.store.pauseRecord(sessionId)?.was === 'queued'
    if (!meta || (meta.status !== 'queued' && !pausedQueued) || this.kickoffs.has(sessionId)) throw new Error(QUEUE_LEFT_BEHIND)
    if (pausedQueued) this.unpauseQueued(sessionId)
    // Taken out by hand, as a Stop: the host resumes it no more.
    this.noteHalt([sessionId])
    this.resumer.halted([sessionId])
    this.leaveQueue(sessionId)
  }

  /** User-facing hard Stop ends every active or paused member of the visible
   *  root tree. Agent supervision still uses interrupt() for one child. */
  async stopRun(sessionId: string, opts: { person?: boolean } = {}): Promise<void> {
    const rootId = this.rootSessionOf(sessionId)
    await this.stopTree(rootId, opts, sessionId)
    // His Stop lets what a pause held go, as a stopped turn's queued words do: each row at rest and unpaused.
    this.releaseHeld(rootId)
  }

  /** Stop one thread and what it started (its subagents), never its parent:
   *  a menu's Stop on a subagent, and a master's interrupt_agent on a batch
   *  thread, whose subagents would otherwise report back and wake it. */
  async stopSubtree(sessionId: string, opts: { person?: boolean } = {}): Promise<void> {
    await this.stopTree(sessionId, opts)
    this.releaseHeld(this.rootSessionOf(sessionId))
  }

  /** Interrupt every live member of the subtree at rootId — Stop semantics
   *  for flows (delete, archive) that act on the given thread, not the
   *  visible root. A queued member leaves the queue, so nothing of a
   *  stopped or archived tree starts later. */
  private async stopTree(rootId: string, opts: { person?: boolean } = {}, pressed = rootId): Promise<void> {
    const tree = this.sessionTree(rootId).filter(
      (session) => session.status === 'paused' || session.status === 'queued' || LIVE_STATUSES.has(session.status)
    )
    for (const session of tree) if (session.id !== rootId && session.status !== 'queued') this.quietSettles.add(session.id)
    // A stopped tree stays stopped: the host resumes none of it.
    this.noteHalt(this.sessionTree(rootId).map((session) => session.id))
    // Nor does a far thread it started that still waits in line on its host (crossHostAgents.ts cancelQueued).
    void this.stopFar?.(this.sessionTree(rootId).map((session) => session.id))
    this.resumer.halted(this.sessionTree(rootId).map((session) => session.id))
    // His Stop answers a steer on the thread he pressed it on; the rest of the tree stops outright.
    await Promise.allSettled(tree.map((session) => this.interrupt(session.id, session.id === pressed ? opts : {})))
    // What a pause held is let go by his Stop's own entries (`stopRun`, `stopSubtree`), never by the teardown Archive
    // and Delete share with them.
  }

  /** Pause a visible root and every live descendant. State lands before any
   *  provider interrupt, so late callbacks can only observe `paused`. */
  async pauseRun(sessionId: string): Promise<void> {
    const rootId = this.rootSessionOf(sessionId)
    // By pauseTree's own rule: a row still queued, or one whose start the scheduler picked and has not handed over yet
    // (it reads starting while its brief is prepared, R4-S4).
    const queued = this.isMaster(rootId) ? batchChildIds(this.indexOf().byMaster.get(rootId) ?? [], rootId).filter((id) => this.row(id)?.status === 'queued' || this.store.owedStart(id)?.state === 'picked') : []
    // Its queued batch threads are held first, before any interrupt is awaited: a slot that frees while the cascade
    // still waits on a preparing harness starts none of them (R2-S7). Each hold's state lands at the call.
    const holds = queued.map((id) => this.pauseTree(id))
    // A master whose batch has a thread waiting to start, here or on another host, is paused with it, so his Resume
    // shows on the master (R1-O2, R2-S7).
    await this.pauseTree(rootId, queued.length > 0 || (this.isMaster(rootId) && (batches()?.farQueued?.(rootId) ?? false)))
    await Promise.allSettled(holds)
    await this.cascadeBatch('pause', rootId)
  }

  /** `forBatch`: the root is paused even with nothing of its own at work (a master for its queued batch), uncut. */
  private async pauseTree(rootId: string, forBatch = false): Promise<void> {
    // A review seat is the engine's (reviews/engine.ts): no pause of its thread's tree, nor Pause all, takes it.
    const tree = this.sessionTree(rootId).filter((session) => !isReviewSeat(session.id))
    // A pause is his word on the whole tree, a member at rest on a failure too (a watching master the host was going to resume).
    this.noteHalt(tree.map((session) => session.id))
    for (const { id } of tree) this.pauses.set(id, this.pausesOf(id) + 1)
    // Marked as a pause's: his Resume of the tree gives each such stop back to the resumer (`resumeTree`).
    this.resumer.halted(tree.map((session) => session.id), { pause: true })
    // A member whose owed start a pick holds before its dispatch is paused as a queued row, whatever its status says
    // (queued still, or starting): its start never reached the harness, so no turn is cut. A root still waiting in the
    // queue (a batch thread at the running cap or behind `after`) is paused the same way, or the scheduler would start
    // it under his Pause (R1-O2).
    // A queued member deeper in the tree is held by the tree's own pause (the scheduler's `heldBack`) and stays queued.
    const picked = tree.filter((session) => (session.status === 'queued' && session.id === rootId) || this.store.owedStart(session.id)?.state === 'picked')
    // A member whose only work is a queue release still in preparation (starting, its item not handed over): no turn
    // is open, so the pause is uncut; the release stands down to the head, and his Resume releases it.
    const releasing = tree.filter((session) => session.status === 'starting' && this.handing.get(session.id)?.handed === false && !picked.includes(session))
    const live = tree.filter(
      (session) =>
        !picked.includes(session) &&
        !releasing.includes(session) &&
        (session.status === 'starting' ||
        session.status === 'running' ||
        session.status === 'waiting')
    )
    // A tree whose only work is a host nudge on its way (its harness booting, its text being prepared: no row says
    // running before its text is in) is paused too: its root reads paused for the tree, so his Resume shows and gives
    // the stops back (`resumeTree`).
    const nudged = tree.some((session) => this.nudging.has(session.id))
    const idleTree = live.length === 0 && picked.length === 0 && releasing.length === 0 && !nudged
    if (idleTree && !forBatch) return

    const root = tree.find((session) => session.id === rootId)
    // A row already paused keeps its pause as it was written: a second Pause (Pause all reaching a batch root twice,
    // another control) changes nothing.
    const held = [...live, ...picked, ...releasing]
    const targets = (root && !held.some((session) => session.id === rootId) ? [root, ...held] : held).filter((session) => session.status !== 'paused')
    const now = Date.now()
    for (const session of targets) {
      const frozenActiveElapsed = Math.max(
        0,
        session.busySince === null ? (session.frozenActiveElapsed ?? 0) : now - session.busySince
      )
      // Its pause record, written once: the row was live, so a turn was cut; or it stood only for its tree, and keeps the
      // status the Pause found.
      this.store.putPauseRecord(
        session.id,
        picked.includes(session) ? { cut: false, was: 'queued' } : releasing.includes(session) ? { cut: false, was: this.handing.get(session.id)?.was ?? 'idle' } : { cut: live.includes(session), was: session.status }
      )
      this.appendStatus(session.id, 'paused')
      // A message of his the paused turn had not read, or one still on its way, settles no question after this: it is
      // read when the turn goes on (pointAtSteer, pointOpenCards).
      this.steersSettled(session.id)
      this.bumpSteerEra(session.id)
      // The pause cuts the turn off: a plan_complete it called runs on no later settle, and a compaction it ran ends
      // (Resume sends its continuation, never the compaction).
      takeCompletion(session.id)
      this.compactions.delete(session.id)
      const next = this.store.updateSession(session.id, {
        status: 'paused',
        busySince: null,
        pausedAt: now,
        frozenActiveElapsed
      })
      // Paused by the user: no boot brings it back on its own.
      this.store.clearResumeAfterBoot([session.id])
      this.activities.delete(session.id)
      if (next) this.notifyMeta(next)
    }

    // A picked start stands down at its own dispatch check (`startQueued`): there is no turn to interrupt, nor in a
    // root paused for its batch alone.
    if (idleTree) return
    await Promise.allSettled(
      targets.filter((session) => !picked.includes(session) && !releasing.includes(session)).map(async (session) => {
        const handle =
          this.handles.get(session.id) ??
          (await this.starting.get(session.id)?.catch(() => undefined))
        handle?.interrupt()
      })
    )
  }

  /** Resume paused descendants deepest-first. Each session stays paused
   *  until its replacement handle accepts the control send. `asked`: his
   *  stops and pauses of every thread when he pressed (`halts`), read once
   *  by a Resume of many; a Pause since ends the Resume wherever it has not
   *  reached yet, the master's cascade included. */
  async resumePausedRun(sessionId: string, asked: ReadonlyMap<string, number> = new Map(this.halts)): Promise<void> {
    const rootId = this.rootSessionOf(sessionId)
    if (await this.resumeTree(rootId, asked)) await this.cascadeBatch('resume', rootId, asked)
  }

  /** Pause and Resume on a master reach every root of its batch on this
   *  host, four at a time (sessionBatch.ts); Stop stays per thread. A
   *  child that fails is logged and the rest still move. */
  private async cascadeBatch(action: 'pause' | 'resume', rootId: string, asked?: ReadonlyMap<string, number>): Promise<void> {
    if (!this.isMaster(rootId)) return
    /** A Resume's far share goes only while the press it came from still stands (no Pause or Stop of the master since). */
    const stands = (): boolean => action !== 'resume' || !asked || this.haltsOf(rootId) === (asked.get(rootId) ?? 0)
    const ids = batchChildIds(this.indexOf().byMaster.get(rootId) ?? [], rootId)
    if (ids.length === 0) {
      if (stands()) await batches()?.cascade(rootId, action)
      return
    }
    const result = await runSessionBatch(action, ids, {
      rootOf: (id) => this.rootSessionOf(id),
      run: (what, id) => (what === 'pause' ? this.pauseTree(id) : this.resumeTree(id, asked).then(() => {}))
    })
    for (const f of result.failed) console.log(`[master] ${action} of batch thread ${f.sessionId} failed: ${f.error}`)
    // The batch's threads on other hosts follow over their links (batch.ts cascade).
    if (stands()) await batches()?.cascade(rootId, action)
  }

  /** Answers false when his Pause or Stop since `asked` ends this Resume: the tree stays as he left it. */
  private async resumeTree(rootId: string, asked?: ReadonlyMap<string, number>): Promise<boolean> {
    // A kickoff in flight in the tree returns first (its stand-down reads his Pause's count): the Resume then acts on
    // the row it left, never on one two owners hold.
    for (let flight = this.kickoffInTree(rootId); flight && !this.closed; flight = this.kickoffInTree(rootId)) await flight.done
    const tree = this.sessionTree(rootId)
    if (asked && tree.some((session) => this.haltsOf(session.id) !== (asked.get(session.id) ?? 0))) return false
    const depth = new Map<string, number>()
    for (const session of tree) {
      let value = 0
      let cursor = session
      while (cursor.parentId) {
        value++
        const parent = tree.find((candidate) => candidate.id === cursor.parentId)
        if (!parent) break
        cursor = parent
      }
      depth.set(session.id, value)
    }
    const paused = tree
      .filter((session) => session.status === 'paused')
      .sort((a, b) => (depth.get(b.id) ?? 0) - (depth.get(a.id) ?? 0))
    const failures: unknown[] = []
    for (const session of paused) {
      // Its pause record says what to do. A row paused only for its tree goes back as the Pause found it, with nothing
      // sent; its stop goes to its path below (`unpaused`). Only a cut turn gets its continuation. A row with no record
      // was paused before records were kept, and reads as cut.
      const record = this.store.pauseRecord(session.id)
      if (record?.cut === false) {
        this.settleUnsentPause(session.id, record.was)
        continue
      }
      try {
        // His Pause came while this Resume booted: the tree is his paused one again, and the Resume goes no further.
        if (!(await this.resumePausedSession(session.id, asked?.get(session.id)))) return false
      } catch (error) {
        failures.push(error)
      }
    }
    // A member the pause found stopped on a limit or a cut turn is the host's to resume again, as it was before the
    // pause; one the host will no longer resume tells its parent now.
    this.resumer.unpaused(tree.map((session) => session.id))
    // What his Pause held goes now, through the one release. An empty queue leaves the stop to its policy.
    this.releaseHeld(rootId)
    // A pass or a reminder his Pause stood down, owed by a row now at rest with nothing else to run, goes now (R2-S6).
    this.releaseOwedPasses(rootId)
    // A boot resume the pause kept back in the queue is a candidate again.
    this.scheduler.schedule()
    if (failures.length > 0) {
      throw new AggregateError(failures, `failed to resume ${failures.length} paused session(s)`)
    }
    return true
  }

  /** A kickoff in flight in the tree, if any. */
  private kickoffInTree(rootId: string): { done: Promise<void> } | undefined {
    for (const { id } of this.sessionTree(rootId)) {
      const flight = this.kickoffs.get(id)
      if (flight) return flight
    }
    return undefined
  }

  /** Paused rows whose Resume is under way: a second Resume reaching one meanwhile (Resume all reaching a batch root by
   *  its own selection and by its master's cascade) sends nothing. */
  private readonly resumingPaused = new Set<string>()

  /** A queued kickoff whose send is in flight, and whether its driver said idle meanwhile (`startQueued`). */
  private readonly kicking = new Map<string, { idle: boolean }>()

  /** Answers false when his Pause came while this Resume booted or prepared: the row stays paused, with its record. */
  private async resumePausedSession(sessionId: string, asked?: number): Promise<boolean> {
    if (this.resumingPaused.has(sessionId)) return true
    this.resumingPaused.add(sessionId)
    try {
      return await this.resumePausedTurn(sessionId, asked)
    } finally {
      this.resumingPaused.delete(sessionId)
    }
  }

  private async resumePausedTurn(sessionId: string, given?: number): Promise<boolean> {
    const before = this.store.getSession(sessionId)
    if (!before || before.status !== 'paused') return true
    // His Pause or Stop since he pressed ends this Resume: the halt count every continue reads.
    const asked = given ?? this.haltsOf(sessionId)
    const still = (): boolean => !this.closed && this.haltsOf(sessionId) === asked
    if (!still()) return false
    const frozen = Math.max(0, before.frozenActiveElapsed ?? 0)
    await this.dropHandle(sessionId)
    void this.armBaseline(sessionId)
    const handle = await this.handleFor(sessionId)
    if (!still()) return false
    try {
      await this.sendCarryingRules(
        handle,
        sessionId,
        '<continue-paused-run>\nThe user paused this turn and has now continued it. Inspect your task list and your last actions, then continue the interrupted work exactly where you left off. Do not restart completed work.\n</continue-paused-run>',
        { still }
      )
    } catch (error) {
      if (error instanceof SendStoodDown) return false
      throw error
    }
    // His Pause came while the harness's answer was still to come (Codex's turn/start): the row stays paused with its
    // record, and the turn the continuation opened is stopped.
    if (!still()) {
      handle.interrupt()
      return false
    }
    const now = Date.now()
    this.appendStatus(sessionId, 'running')
    const next = this.store.updateSession(sessionId, {
      status: 'running',
      busySince: now - frozen,
      pausedAt: null,
      frozenActiveElapsed: null
    })
    this.store.putPauseRecord(sessionId, null)
    this.recordMidTurn(sessionId, now)
    this.lastActivity.set(sessionId, now)
    if (next) this.notifyMeta(next)
    return true
  }

  /**
   * A proof's seam (index.ts `session.markStatus`, isolated instances only):
   * a status with no harness behind it, so scripts/e2e-mac-bridge.ts can
   * pause a thread and continue it. Straight to the row, as pauseRun writes
   * its own: append() would drop a status while the row says paused.
   */
  markStatusForProof(sessionId: string, status: 'running' | 'idle' | 'done'): void {
    if (!this.store.getSession(sessionId)) throw new Error(`unknown session: ${sessionId}`)
    if (status === 'running') this.proofRunning.add(sessionId)
    else this.proofRunning.delete(sessionId)
    this.harnessGoneSince.delete(sessionId)
    this.appendStatus(sessionId, status)
    const next = this.store.updateSession(sessionId, {
      status,
      busySince: status === 'running' ? Date.now() : null,
      pausedAt: null,
      frozenActiveElapsed: null
    })
    if (next) this.notifyMeta(next)
  }

  private sessionTree(rootId: string): SessionMeta[] {
    const index = this.indexOf()
    const tree: SessionMeta[] = []
    const pending = [rootId]
    const seen = new Set<string>()
    while (pending.length > 0) {
      const id = pending.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      const session = index.byId.get(id)
      if (!session) continue
      tree.push(session)
      for (const child of index.byParent.get(id) ?? []) pending.push(child.id)
    }
    return tree
  }

  isTreePaused(sessionId: string): boolean {
    return this.sessionTree(this.rootSessionOf(sessionId)).some(
      (session) => session.status === 'paused'
    )
  }

  /** Set or replace the thread's goal. The harness confirms with a goal
   *  event — nothing is emitted here, so there are never duplicate rows. */
  async setGoal(sessionId: string, condition: string): Promise<void> {
    await this.goalCall(sessionId, (h) => {
      if (!h.setGoal) throw new Error('this provider has no goal support')
      return h.setGoal(condition)
    })
  }

  async clearGoal(sessionId: string): Promise<void> {
    await this.goalCall(sessionId, (h) => {
      if (!h.clearGoal) throw new Error('this provider has no goal support')
      return h.clearGoal()
    })
  }

  /** Compact the conversation in place. Boots a handle for an idle thread
   *  (resume keeps the transcript); the harness reports progress as
   *  compaction events and settles the status through the turn. */
  async compact(sessionId: string): Promise<void> {
    // One compaction at a time, whichever way it came: a press while one runs or waits in the queue is that one, and
    // one waiting on a thread at rest goes now.
    if (this.compactions.has(sessionId) || this.owesCompaction(sessionId)) return
    if (this.queues.get(sessionId)?.some(isQueuedCommand)) return this.drainIfSettled(sessionId, false)
    // Claude's, Codex's and Antigravity's compaction is a turn that settles, which clears the claim; Muse's opens none
    // to clear it. An agy session that offers no /compact refuses the call at once (its driver's `compacts()`), and the
    // refusal lets the claim go below.
    const provider = this.store.getSession(sessionId)?.provider
    const claims = provider === 'claude' || provider === 'codex' || provider === 'antigravity'
    if (claims) this.compactions.add(sessionId)
    try {
      await this.goalCall(sessionId, (h) => {
        if (!h.compact) throw new Error('this provider cannot compact')
        // Archived or deleted while the harness booted: nothing reaches the handle the teardown is putting down.
        if (this.tornDown(sessionId)) throw new Error('the thread was archived')
        return h.compact()
      })
    } catch (err) {
      if (claims) {
        this.compactions.delete(sessionId)
        // What waited behind it goes now.
        this.drainIfSettled(sessionId, false)
      }
      throw err
    }
  }

  /** Kill the background work a watching thread waits on: drop the
   *  harness of every watching member of the tree (its monitors, crons and
   *  background shells die with the process) and settle those rows idle.
   *  A running turn is never touched; Stop is for that. */
  /** Stop one background task of a live thread (session.stopTask). The
   *  CLI's stopped notification retires it through the usual path. */
  async stopTask(sessionId: string, taskId: string): Promise<void> {
    const handle = this.handles.get(sessionId)
    if (!handle?.stopTask) throw new Error('no live harness')
    await handle.stopTask(taskId)
  }

  async killBackground(sessionId: string): Promise<void> {
    const tree = this.sessionTree(this.rootSessionOf(sessionId)).filter((s) => s.status === 'watching')
    for (const s of tree) this.stopWatching.add(s.id)
    await Promise.allSettled(tree.map((s) => this.dropHandle(s.id)))
  }

  private async goalCall(sessionId: string, fn: (h: DriverHandle) => Promise<void>): Promise<void> {
    const handle = await this.handleFor(sessionId)
    this.lastActivity.set(sessionId, Date.now())
    try {
      await fn(handle)
    } catch (err) {
      // Same recovery as send(): a dead harness reboots (resume keeps the
      // conversation) and takes the call.
      if (err instanceof Error && err.message.includes('harness gone')) {
        await this.dropHandle(sessionId)
        await fn(await this.handleFor(sessionId))
        return
      }
      throw err
    }
  }

  /**
   * Ask the user to approve a tool call and wait for the answer. Emits the
   * approval-request and waiting status, resolves through approve(), and
   * auto-denies on timeout, abort, or when the session's handle drops.
   */
  requestApproval(sessionId: string, req: ApprovalRequest): Promise<boolean> {
    if (this.closed) return Promise.resolve(false)
    // A review seat reads and reports (reviews/engine.ts): whatever its harness asks to do beyond that is denied at
    // once, with no card and whatever Away or full access would allow.
    if (isReviewSeat(sessionId)) return Promise.resolve(false)
    const requestId = req.requestId ?? `a-${nanoid(8)}`
    const toolKey = `${sessionId}\0${requestId}`
    // A code card asks him whoever else is there: only he has the code (requestCode).
    if (this.codeCards.has(toolKey)) return this.raiseApproval(sessionId, req, requestId, toolKey)
    // Nobody is there to answer: allowed at once (denied for a computer act
    // that spends money, and for what a Work thread may not do without the
    // owner: awayVerdict), one quiet row says what was decided. No card.
    // Only this thread's own workspace's switch counts (awayFor). Full access
    // allows what Away allows, with no row, away or not: its tools run
    // unasked anyway; what Away would deny still asks him as a card, or is
    // denied with a row while he is away (askDecider, decideAsk).
    const verdict = !req.awayDenies && this.awayAllows(sessionId, req.toolName) ? 'allow' : 'deny'
    const decider = this.askDecider(sessionId, verdict)
    const decided = decideAsk(decider, verdict)
    if (decider === 'away') {
      const allow = decided === 'allow'
      this.awayNotice(sessionId, allow ? 'allowed' : 'approval', approvalLine(req.toolName, req.input, req.title))
      return Promise.resolve(allow)
    }
    if (decided === 'allow') return Promise.resolve(true)
    return this.raiseApproval(sessionId, req, requestId, toolKey)
  }

  /** The card's rows and its wait: requestApproval's, once nobody but him answers it. */
  private raiseApproval(sessionId: string, req: ApprovalRequest, requestId: string, toolKey: string): Promise<boolean> {
    let pending = this.pendingApprovals.get(sessionId)
    if (!pending) {
      pending = new Map()
      this.pendingApprovals.set(sessionId, pending)
    }
    const map = pending
    this.pendingApprovalTools.set(toolKey, req.toolName)
    if (req.awayDenies) this.pendingAwayDenies.add(toolKey)
    this.append(sessionId, {
      type: 'approval-request',
      requestId,
      toolName: req.toolName,
      input: req.input,
      title: req.title,
      callId: req.callId,
      ...(req.choices ? { choices: req.choices } : {})
    })
    this.append(sessionId, { type: 'status', status: 'waiting', detail: 'awaiting approval' })
    return new Promise((resolve) => {
      const finish = (allow: boolean, auto = false): void => {
        if (!map.delete(requestId)) return
        this.pendingApprovalTools.delete(toolKey)
        this.pendingAwayDenies.delete(toolKey)
        clearTimeout(timer)
        this.append(sessionId, { type: 'approval-resolved', requestId, allow, auto })
        // back to running only from this wait: a card withdrawn after the turn settled (a computer call left pending) leaves the thread idle
        if (map.size === 0 && this.get(sessionId)?.status === 'waiting' && !this.openCards(sessionId).length) this.append(sessionId, { type: 'status', status: 'running' })
        resolve(allow)
      }
      const timer = setTimeout(() => finish(false, true), APPROVAL_TIMEOUT_MS)
      map.set(requestId, finish)
      req.signal?.addEventListener('abort', () => finish(false, true), { once: true })
    })
  }

  /**
   * A one-time code from him for a computer call (shared/computer/codeCard.ts): an approval row whose tool is
   * `computer_code`, which the window draws with a field. His code comes back through giveCode, never a row, the
   * card's answer or a log. Away and Full access never answer it, since nobody else has the code; the notifier tells
   * his phone. Resolves null on Deny, a timeout, the signal (the field went, the turn stopped) or the handle dropping.
   */
  async requestCode(sessionId: string, req: { input: CodeCardInput; callId?: string; signal?: AbortSignal }): Promise<string | null> {
    if (this.closed) return null
    const requestId = `a-${nanoid(8)}`
    const toolKey = `${sessionId}\0${requestId}`
    this.codeCards.add(toolKey)
    try {
      const given = await this.requestApproval(sessionId, {
        requestId,
        toolName: CODE_CARD_TOOL,
        input: req.input,
        title: codeCardTitle(req.input),
        ...(req.callId ? { callId: req.callId } : {}),
        ...(req.signal ? { signal: req.signal } : {})
      })
      return given ? (this.givenCodes.get(toolKey) ?? null) : null
    } finally {
      this.codeCards.delete(toolKey)
      this.givenCodes.delete(toolKey)
    }
  }

  /** His code for a waiting code card (`computer.code`): false when no such card waits. The code is never written. */
  giveCode(sessionId: string, requestId: string, code: string): boolean {
    const toolKey = `${sessionId}\0${requestId}`
    const finish = this.pendingApprovals.get(sessionId)?.get(requestId)
    if (!this.codeCards.has(toolKey) || !finish || !isCode(code)) return false
    this.givenCodes.set(toolKey, code)
    finish(true)
    return true
  }

  /** Whether a waiting card takes a code rather than Allow (requestCode): its Allow is refused, its Deny stands. */
  isCodeCard(sessionId: string, requestId: string): boolean {
    return this.codeCards.has(`${sessionId}\0${requestId}`)
  }

  /** The tool a pending approval raised through requestApproval guards, or null (none pending, or a driver's own prompt). */
  pendingApprovalTool(sessionId: string, requestId: string): string | null {
    return this.pendingApprovalTools.get(`${sessionId}\0${requestId}`) ?? null
  }

  private denyPendingApprovals(sessionId: string): void {
    const pending = this.pendingApprovals.get(sessionId)
    if (!pending) return
    for (const finish of [...pending.values()]) finish(false, true)
    this.pendingApprovals.delete(sessionId)
  }

  /** `reason` reaches the model where the harness's deny carries words (away.ts's denial). */
  async approve(sessionId: string, requestId: string, allow: boolean, reason?: string): Promise<void> {
    if (allow && this.isCodeCard(sessionId, requestId)) throw new Error('this card takes the code itself')
    const finish = this.pendingApprovals.get(sessionId)?.get(requestId)
    if (finish) {
      finish(allow)
      return
    }
    if (this.handles.get(sessionId)?.approve?.(requestId, allow, reason)) return
    // Stale request: asked by a previous process of this harness, whose
    // resolver died with it. Settle the card so it can't wedge the UI —
    // the tool call it guarded is gone either way.
    if (this.unresolvedRequest(sessionId, requestId, 'approval')) {
      this.append(sessionId, { type: 'approval-resolved', requestId, allow })
    }
  }

  /**
   * Put questions to him from a tool call and wait for the answers: the door
   * for a harness with no ask of its own (agy, through the app bridge's
   * ask_user_question). The card is a `question-request` row emitted as a
   * driver's is, so everything a driver's question gets follows: Needs you,
   * Away's and the ask-nothing rule's recommended pick (interceptAway), a
   * message of his as the answer, a master's answer_agent, a far master's
   * ruling. No timeout of its own: the card stays open until his answer or
   * the turn's end. A call may wait `holdMs` at most (agy cuts an MCP call at
   * 3 minutes): it then resolves 'waiting' and the card stays, and a call
   * with the same questions in the same turn picks that card up again, or
   * its answers if they came between. Resolves null when the call was
   * cancelled (`signal`), the turn ended under it or the thread went.
   */
  askQuestions(
    sessionId: string,
    questions: Extract<AgentEvent, { type: 'question-request' }>['questions'],
    opts: { callId?: string; signal?: AbortSignal; holdMs?: number } = {}
  ): Promise<string[][] | null | 'waiting'> {
    if (this.closed || !this.get(sessionId) || opts.signal?.aborted) return Promise.resolve(null)
    const key = JSON.stringify(questions)
    let held = this.heldQuestions.get(sessionId)
    if (!held) {
      held = new Map()
      this.heldQuestions.set(sessionId, held)
    }
    const again = [...held.values()].find((q) => q.key === key && !q.waiter)
    if (again?.answers !== undefined) {
      held.delete(again.requestId)
      if (!held.size) this.heldQuestions.delete(sessionId)
      return Promise.resolve(again.answers)
    }
    const asked: HeldQuestion = again ?? { requestId: `q-${nanoid(8)}`, key }
    held.set(asked.requestId, asked)
    return new Promise((resolve) => {
      const detach = (outcome: 'waiting' | null): void => {
        if (asked.waiter !== settle) return
        asked.waiter = undefined
        cleanup()
        resolve(outcome)
      }
      const cleanup = (): void => {
        clearTimeout(timer)
        opts.signal?.removeEventListener('abort', cancel)
      }
      const settle = (answers: string[][] | null): void => {
        cleanup()
        resolve(answers)
      }
      const cancel = (): void => detach(null)
      asked.waiter = settle
      const timer = opts.holdMs ? setTimeout(() => detach('waiting'), opts.holdMs) : undefined
      opts.signal?.addEventListener('abort', cancel, { once: true })
      if (again) return
      this.emitHeld(sessionId, { type: 'question-request', requestId: asked.requestId, questions, ...(opts.callId ? { callId: opts.callId } : {}) })
      if (held.has(asked.requestId) && asked.answers === undefined) this.emitHeld(sessionId, { type: 'status', status: 'waiting', detail: 'awaiting answer' })
    })
  }

  /** A row of a question askQuestions holds, written as a driver's emit is (Away and the message marks see it). */
  private emitHeld(sessionId: string, event: AgentEvent): void {
    if (!this.interceptAway(sessionId, event)) this.append(sessionId, this.markedAnswer(sessionId, event))
  }

  /** Answers to a question its call still waits on: one askQuestions holds, else the live driver's. False when neither took them. */
  private answerLive(sessionId: string, requestId: string, answers: string[][] | null): boolean {
    const held = this.heldQuestions.get(sessionId)
    const asked = held?.get(requestId)
    if (asked && asked.answers === undefined) {
      const waiter = asked.waiter
      // A call waits: it takes them. None does (its hold ran out): they are kept for the call that asks again.
      if (waiter) {
        held!.delete(requestId)
        if (!held!.size) this.heldQuestions.delete(sessionId)
        asked.waiter = undefined
      } else asked.answers = answers
      // A driver writes the resolved row and its `running` as its question's call returns: so does this door.
      this.emitHeld(sessionId, { type: 'question-resolved', requestId, answers })
      if (this.get(sessionId)?.status === 'waiting' && !this.openCards(sessionId).length && !this.pendingApprovals.get(sessionId)?.size) this.emitHeld(sessionId, { type: 'status', status: 'running' })
      waiter?.(answers)
      return true
    }
    return this.handles.get(sessionId)?.answer?.(requestId, answers) ?? false
  }

  /** The questions askQuestions holds for a thread, ended with no answer and no row: its turn is over, or it went. */
  private dropHeldQuestions(sessionId: string): void {
    const held = this.heldQuestions.get(sessionId)
    if (!held) return
    this.heldQuestions.delete(sessionId)
    for (const asked of held.values()) asked.waiter?.(null)
  }

  /** True when the card was settled: a live harness took the answer, or the stale card was resolved here. */
  async answer(sessionId: string, requestId: string, answers: string[][] | null, writer?: string): Promise<boolean> {
    // Only a question the thread still waits on, live harness or not: a driver may keep the call of a question his Stop
    // ended (Codex keeps it past turn/completed), and taking an answer there would run an ended turn.
    if (!this.openQuestions(sessionId).some((open) => open.requestId === requestId)) return false
    if (writer) this.admitThreadWrite(sessionId, writer)
    if (this.answerLive(sessionId, requestId, answers)) return true
    // Stale request: settle the card, then deliver the answers as an
    // ordinary message so the model still receives the decisions.
    // A message already took this card and the driver's resolved row is on its way: nothing settles it twice.
    if (this.answeredInMessage.get(sessionId)?.has(requestId)) return false
    // Only a question the thread still waits on: one its turn ended without an answer (his Stop) is closed, and an answer
    // to it starts nothing. A wait that outlived a restart is still open (`resetStaleStatuses` keeps it).
    const req = this.openQuestions(sessionId).find((open) => open.requestId === requestId)
    if (!req || req.type !== 'question-request') return false
    const answered = answers?.some((a) => a.length) ?? false
    // A thread that may not run (send would refuse the answers) keeps its card: an answer is never settled and then lost.
    const refused = answered ? this.turnRefusalOf?.(sessionId) : null
    if (refused) throw new Error(refused)
    this.append(sessionId, { type: 'question-resolved', requestId, answers })
    this.closeStaleWait(sessionId, answered)
    if (answers && answered) {
      const lines = req.questions
        .map((q, i) => (answers[i]?.length ? `- ${q.question} → ${answers[i].join(', ')}` : null))
        .filter(Boolean)
      await this.send(sessionId, `Answers to your earlier questions:\n${lines.join('\n')}`)
    }
    return true
  }

  /**
   * The questions a thread waits on now: asked since its last turn ended,
   * with no resolved row after them, and not already taken by a message.
   * Read in order from its newest rows, so an old card a dead process left
   * open (every restart before 2026-12-06 left one) is not counted, nor one
   * whose id a later harness used again.
   */
  private openQuestions(sessionId: string): Extract<AgentEvent, { type: 'question-request' }>[] {
    const taken = this.answeredInMessage.get(sessionId)
    return this.openCards(sessionId).filter(
      (req): req is Extract<AgentEvent, { type: 'question-request' }> => req.type === 'question-request' && !taken?.has(req.requestId)
    )
  }

  /** The cards of a thread's own wait, questions and approvals: asked since its last turn ended, none resolved since, read in order.
   *  Kept by request id as the rows are written (`keepOpenCards`), so a wait that background work buried under any
   *  number of rows is still found; a wait from before the record was kept is read from the tail. */
  private openCards(sessionId: string): Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[] {
    const kept = this.store.getSetting(OPEN_CARDS_PREFIX + sessionId)
    if (kept !== null) {
      try {
        return JSON.parse(kept) as Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[]
      } catch {
        // Unreadable: the tail below.
      }
    }
    // Nothing before its last turn's end counts: a few rows when they hold that end, else the whole tail.
    const ends = ({ event }: EventRow): boolean => event.type === 'turn-complete' || (event.type === 'status' && TURN_OVER.has(event.status))
    let tail = this.store.lastEvents(sessionId, Math.min(CARD_LOOK_ROWS, this.cardTailRows))
    if (tail.length === CARD_LOOK_ROWS && !tail.some(ends)) tail = this.store.lastEvents(sessionId, this.cardTailRows)
    const open = new Map<string, Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>>()
    for (const { event } of tail.slice(tail.findLastIndex(ends) + 1)) {
      if (event.type === 'question-request' || event.type === 'approval-request') open.set(event.requestId, event)
      else if (event.type === 'question-resolved' || event.type === 'approval-resolved') open.delete(event.requestId)
    }
    return [...open.values()]
  }

  /** A thread's open-cards record rebuilt from its committed rows: read back, a page at a time, to its current turn's
   *  start, and the cards still open there written as the record (none: no record). */
  private recoverOpenCards(sessionId: string): void {
    const key = OPEN_CARDS_PREFIX + sessionId
    const last = this.store.lastEvents(sessionId, 1)[0]?.seq
    if (last === undefined) return this.store.setSetting(key, null)
    const PAGE = 2_000
    const open: Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[] = []
    const closed = new Set<string>()
    let before = last + 1
    walk: for (let pages = 0; pages < 500 && before > 0; pages++) {
      const rows = this.store.events(sessionId, { afterSeq: Math.max(-1, before - 1 - PAGE), beforeSeq: before })
      if (!rows.length) break
      for (let i = rows.length - 1; i >= 0; i--) {
        const event = rows[i].event
        if (event.type === 'turn-complete' || (event.type === 'status' && TURN_OVER.has(event.status))) break walk
        if (event.type === 'question-resolved' || event.type === 'approval-resolved') closed.add(event.requestId)
        else if ((event.type === 'question-request' || event.type === 'approval-request') && !closed.has(event.requestId) && !open.some((r) => r.requestId === event.requestId)) open.push(event)
      }
      before = rows[0].seq
    }
    this.store.setSetting(key, open.length ? JSON.stringify(open.reverse()) : null)
  }

  /** How many of a thread's last rows the tail read of its open cards takes (a wait from before they were kept); tests lower it. */
  cardTailRows = AWAY_SWEEP_ROWS

  /** The open cards of a thread's wait, kept on disk by request id as each row is written: a request opens one, its
   *  resolved row closes it, a turn's end clears them all, as openCards' tail read folds them. */
  private keepOpenCards(sessionId: string, event: AgentEvent): void {
    const key = OPEN_CARDS_PREFIX + sessionId
    const turnOver = event.type === 'turn-complete' || (event.type === 'status' && TURN_OVER.has(event.status))
    if (turnOver) {
      if (this.store.getSetting(key) !== null) this.store.setSetting(key, null)
      this.questionAsks.delete(sessionId)
      // A held question's call ended with its turn (a Stop): its card closed with the rest.
      this.dropHeldQuestions(sessionId)
      return
    }
    if (event.type !== 'question-request' && event.type !== 'approval-request' && event.type !== 'question-resolved' && event.type !== 'approval-resolved') return
    // Each question asked is told apart from an earlier one a new harness numbered alike (askFarRuling binds to it).
    if (event.type === 'question-request') {
      const asked = this.questionAsks.get(sessionId) ?? new Map<string, number>()
      asked.set(event.requestId, ++this.questionAskSeq)
      this.questionAsks.set(sessionId, asked)
    }
    // The row is on disk before the index moves: a crash between them never leaves an indexed card the transcript
    // lacks, nor drops the index of a card the transcript still holds open.
    this.store.flushEvents()
    const raw = this.store.getSetting(key)
    let open: Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[] = []
    try {
      open = raw ? (JSON.parse(raw) as typeof open) : []
    } catch {
      open = []
    }
    open = open.filter((req) => req.requestId !== event.requestId)
    if (event.type === 'question-request' || event.type === 'approval-request') open.push(event)
    this.store.setSetting(key, open.length ? JSON.stringify(open) : null)
  }

  /** Whether the thread reads waiting and a card of its own wait is still open: a question or an approval that reached him. */
  private stillAsked(sessionId: string): boolean {
    if (this.store.getSession(sessionId)?.status !== 'waiting') return false
    return !!this.pendingApprovals.get(sessionId)?.size || this.openCards(sessionId).length > 0
  }

  /**
   * The last question of a wait with no resolver behind it was settled (the
   * host restarted under the card, resetStaleStatuses): the wait is over.
   * An approval a dead process left open holds nothing: its call is gone.
   * With a turn about to start on the answer the row goes idle quietly, so
   * the queue does not drain ahead of it; a Skip is a real idle, and what
   * waited behind the card goes on.
   */
  private closeStaleWait(sessionId: string, turnFollows: boolean): void {
    if (this.store.getSession(sessionId)?.status !== 'waiting') return
    if (this.openQuestions(sessionId).length || this.pendingApprovals.get(sessionId)?.size) return
    const live = this.handles.has(sessionId) || this.starting.has(sessionId)
    if (live && this.store.unresolvedRequests(sessionId, AWAY_SWEEP_ROWS).some((req) => req.type === 'approval-request')) return
    if (!turnFollows) {
      this.append(sessionId, { type: 'status', status: 'idle' })
      return
    }
    this.appendStatus(sessionId, 'idle')
    const next = this.store.updateSession(sessionId, { status: 'idle', busySince: null })
    if (next) this.notifyMeta(next)
  }

  /** A driver's resolved row for a question a message answered says so (`via`). */
  private markedAnswer(sessionId: string, event: AgentEvent): AgentEvent {
    if (event.type !== 'question-resolved') return event
    const marks = this.answeredInMessage.get(sessionId)
    if (!marks?.delete(event.requestId)) return event
    if (!marks.size) this.answeredInMessage.delete(sessionId)
    return event.answers ? { ...event, via: 'message' } : event
  }

  /**
   * A person's message into a thread that waits on a question answers the
   * card: a harness reads input only at its next model request, which the
   * open card holds back, so a message beside the card would wait for the
   * answer it was sent in place of (once 10.5 minutes, until the question
   * expired). The card's resolved row is marked `via: 'message'`. Answers:
   *  - `answered`: a live harness took his words as each question's free
   *    text, and they are the user row. The message is delivered.
   *  - `steer`: the message has files, which an answer cannot carry. The
   *    caller sends it into the turn as a steer, and the card is answered
   *    once the harness has it (stampSteer → pointOpenCards). A harness
   *    that takes no input mid-turn keeps the card, the message queued.
   *  - `stale`: no harness was behind the card (a restart); it is settled
   *    and the wait is over. The caller sends the message as the next turn.
   *  - null: nothing waits on a question, or the message is not his words
   *    for it (an agent's or the app's, an Ask, a codex `/goal`, a send
   *    that switches model): the caller goes on as before.
   */
  private answerByMessage(
    sessionId: string,
    text: string,
    opts: { by?: UserTextBy; steerId?: string; files?: boolean; ask?: boolean; order?: boolean; provider?: string | null; model?: string | null; forward?: boolean; submittedAt?: number }
  ): 'answered' | 'steer' | 'stale' | null {
    // An Ask is a question of his own, never an answer: it waits its turn behind the card, as before. A board's order
    // is never an answer either: he pressed Run again, not a reply to the card.
    if (opts.ask || opts.order || turnByOf(opts.by) !== 'person' || (!text.trim() && !opts.files)) return null
    const meta = this.store.getSession(sessionId)
    if (meta?.status !== 'waiting' || this.isTreePaused(sessionId)) return null
    // A command is never an answer: /compact waits for the turn's end (send queues it), a codex /goal sets the goal.
    if (!opts.forward && (isCompactCommand(text) || (meta.provider === 'codex' && /^\/goal(\s|$)/.test(text.trim())))) return null
    if ((opts.provider && opts.provider !== meta.provider) || (opts.model && opts.model !== meta.model)) return null
    if (!this.openQuestions(sessionId).length) return null
    const handle = this.handles.get(sessionId)
    if (opts.files && handle && handle.alive?.() !== false) return 'steer'
    if (!this.answerOpenCards(sessionId, opts.files ? MESSAGE_QUESTION_REPLY : text)) {
      this.closeStaleWait(sessionId, true)
      return 'stale'
    }
    this.turnBy.set(sessionId, 'person')
    this.readThrough.delete(sessionId)
    this.lastActivity.set(sessionId, Date.now())
    const steerId = opts.steerId ?? randomUUID()
    this.askTurns.delete(sessionId)
    // A message off the queue keeps when he submitted it (Send now into a card): what was sent after what (looks.ts heard).
    this.append(sessionId, { type: 'user-text', text, steerId, by: opts.by, ...(opts.forward ? { forward: true } : {}), ...(opts.submittedAt !== undefined ? { submittedAt: opts.submittedAt } : {}) })
    // The harness has it as the question's result, which the model's next request carries: read, with no wait for a fold.
    this.stampSteer(sessionId, steerId, 'received', { how: 'in-turn' })
    this.resolveSteerWaiters(sessionId, text)
    return 'answered'
  }

  /**
   * Every question the thread waits on, answered with `words` as each one's
   * free text and marked as answered by a message. True when a live harness
   * took one; a card with no resolver behind it is settled where it stands.
   */
  private answerOpenCards(sessionId: string, words: string, open = this.openQuestions(sessionId)): boolean {
    if (!open.length) return false
    // Every question is taken before any driver hears: one that resolves at once must find its mark.
    const marks = this.answeredInMessage.get(sessionId) ?? new Set<string>()
    this.answeredInMessage.set(sessionId, marks)
    for (const req of open) marks.add(req.requestId)
    let live = false
    for (const req of open) {
      const answers = req.questions.map(() => [words])
      if (this.answerLive(sessionId, req.requestId, answers)) {
        live = true
        continue
      }
      this.answeredInMessage.get(sessionId)?.delete(req.requestId)
      this.append(sessionId, { type: 'question-resolved', requestId: req.requestId, answers, via: 'message' })
    }
    if (!this.answeredInMessage.get(sessionId)?.size) this.answeredInMessage.delete(sessionId)
    return live
  }

  /**
   * A message of his has just reached the harness, in the turn it was sent
   * into, while the thread waits on a question: one with files, sent as a
   * steer for that reason, or one whose question arrived while it was on
   * its way. The card would hold it unread, so the card is answered with
   * the line that points at it. Called only where a steer enters a live
   * turn and that turn is still the open one (steerLive, send).
   */
  private pointOpenCards(sessionId: string, steerId: string): void {
    // A thread he paused takes nothing: its cards are his when he comes back to it.
    if (this.isTreePaused(sessionId) || this.store.getSession(sessionId)?.status === 'paused') return
    const steer = this.steers.get(sessionId)?.get(steerId)
    // The same allowance as a question that comes later (pointAtSteer): one message settles so many, and a card past it asks him.
    const left = POINTERS_PER_STEER - (steer?.pointed ?? 0)
    if (!steer || steer.state !== 'sent' || left <= 0) return
    // By the cards themselves, never the row's status: a driver may say `running` as it takes the steer.
    const open = this.openQuestions(sessionId).slice(0, left)
    if (!open.length) return
    steer.pointed = (steer.pointed ?? 0) + open.length
    if (steer.pointed >= POINTERS_PER_STEER) steer.fallback = true
    this.answerOpenCards(sessionId, MESSAGE_QUESTION_REPLY, open)
  }

  /** The still-unresolved question/approval request for an id, if any. */
  private unresolvedRequest(
    sessionId: string,
    requestId: string,
    kind: 'question' | 'approval'
  ): Extract<AgentEvent, { type: 'question-request' | 'approval-request' }> | null {
    // Walked back from the newest row: a resolve comes after its request, so the first of the two met decides.
    const resolved = kind === 'question' ? 'question-resolved' : 'approval-resolved'
    const reqType = kind === 'question' ? 'question-request' : 'approval-request'
    for (const page of logBackward(this.store, sessionId)) {
      for (let i = page.length - 1; i >= 0; i--) {
        const event = page[i].event
        if (event.type === resolved && event.requestId === requestId) return null
        if (event.type === reqType && event.requestId === requestId) return event
      }
    }
    return null
  }

  async rename(sessionId: string, title: string): Promise<void> {
    const t = title.trim().slice(0, 120)
    if (!t) return
    // A deliberate rename wins over any generated title still in flight.
    this.pendingTitles.delete(sessionId)
    const next = this.store.updateSession(sessionId, { title: t })
    if (next) this.notifyMeta(next)
  }

  /** A subagent the spawner did not name: write its title from the task now,
   *  not after its first turn. Its current title (the task's first line)
   *  stays until the new one lands, and stays for good when no title comes
   *  back; a rename meanwhile wins, as for a root thread. */
  titleFromTask(sessionId: string, text: string): void {
    if (this.closed) return
    const placeholder = this.store.getSession(sessionId)?.title
    if (placeholder === undefined || !text.trim()) return
    this.pendingTitles.set(sessionId, { placeholder, text })
    this.maybeRetitle(sessionId)
  }

  /** After the first turn: swap the sliced-first-message placeholder for a
   *  generated title. Skips silently if the user renamed meanwhile. */
  private maybeRetitle(sessionId: string): void {
    if (this.closed) return
    const pending = this.pendingTitles.get(sessionId)
    if (!pending) return
    this.pendingTitles.delete(sessionId)
    if (this.store.getSession(sessionId)?.title !== pending.placeholder) return
    void generateTitle(pending.text).then((title) => {
      if (this.closed) return
      if (!title) return
      const cur = this.store.getSession(sessionId)
      if (!cur || cur.title !== pending.placeholder) return
      const next = this.store.updateSession(sessionId, { title })
      if (next) this.notifyMeta(next)
    }).catch((error) => {
      console.warn(`[sessions] title for ${sessionId} failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** Fast mode / context window / model: persist and drop the handle — the
   *  next send boots the harness fresh (resume keeps the conversation). A
   *  harness that takes its speed with each turn (`liveTune`, Codex) keeps
   *  its process for a speed change: the next turn carries it.
   *  Mid-turn the drop waits for the turn to settle, so the stream is not
   *  cut. A model of another provider is left to send(), which switches
   *  the harness with a transcript handoff; the same provider's model
   *  lands now, so the thread's account re-picks for it at once. */
  async tune(
    sessionId: string,
    patch: { fast?: boolean; ultrafast?: boolean; context1m?: boolean; model?: string },
    /** `hold`: the caller continues the thread itself, so what parked waits for that send.
     *  `still`: asked once the old harness is down, right before the row changes; false changes nothing.
     *  `his`: the call is his own (playbook/ledger.ts `isHisCall`): a batch thread's change is kept in `his_changes`. */
    opts: { hold?: boolean; still?: () => boolean; his?: boolean } = {}
  ): Promise<void> {
    const meta = this.store.getSession(sessionId)
    if (!meta) throw new Error(`unknown session: ${sessionId}`)
    const { model: requested, ...rest } = patch
    // One service tier at a time: turning either speed on turns the other off.
    if (rest.ultrafast) rest.fast = false
    else if (rest.fast) rest.ultrafast = false
    const routed = requested ? resolveModel(meta.provider, requested) : null
    const model = routed && routed.provider === meta.provider ? routed.model : undefined
    const modelChanged = model !== undefined && model !== meta.model
    if (modelChanged && (rest.context1m ?? meta.context1m) && !keepsWiderWindow(meta.provider, model)) rest.context1m = false
    // Nothing moves (the card's continue already landed the model): no reboot owed.
    const moved = (Object.keys(rest) as (keyof typeof rest)[]).filter((k) => rest[k] !== undefined && meta[k] !== rest[k])
    // A model he picks is his, the one it is on included: a thread the fallback moved goes back to Fable by itself no more.
    if (model !== undefined) this.store.putFableFall(sessionId, null)
    if (!modelChanged && !moved.length) return
    // Speed alone rides the next turn on a harness that takes it per turn (`liveTune`): nothing reboots.
    const perTurn = !modelChanged && moved.every((k) => k === 'fast' || k === 'ultrafast') && BUILT_IN_DRIVERS[meta.provider]?.liveTune === true
    if (!perTurn) {
      if (LIVE_STATUSES.has(meta.status)) this.pendingReboot.add(sessionId)
      else await this.dropHandle(sessionId)
    }
    if (opts.still && !opts.still()) return
    // A model picked here keeps the thread's effort, except a mode rung the new model does not list (`persistent`).
    const effort = modelChanged && isModeRung(meta.reasoning) ? { reasoning: clampReasoning(meta.provider, model!, meta.reasoning) } : {}
    const next = this.store.updateSession(sessionId, modelChanged ? { ...rest, model, ...effort } : rest)
    if (next) this.notifyMeta(next)
    if (modelChanged && opts.his) {
      const at = Date.now()
      currentLedger()?.hisChange({ sessionId, kind: 'model', before: meta.model, after: model!, at })
      if (effort.reasoning) currentLedger()?.hisChange({ sessionId, kind: 'reasoning', before: meta.reasoning, after: effort.reasoning, at })
    }
    if (modelChanged) {
      this.expectAccount(sessionId, { fresh: true })
      this.releaseCapHold(sessionId, { drain: !opts.hold })
    }
  }

  /** Edit a live orchestration thread's per-run tune. The handle drops so
   *  the next send boots with the new prompt/rules (resume keeps the
   *  conversation); spawn caps read rules per call and apply at once.
   *  Mid-turn the drop is deferred to the settling status event — a
   *  disposed streaming handle would mute the rest of the turn. A master's
   *  standing rules ride the same row (the rules dialog's save): they
   *  reboot nothing, and its batch hears what changed (masterRules.ts). */
  async setThreadRules(
    sessionId: string,
    threadRules: SessionMeta['threadRules'] | null
  ): Promise<void> {
    const before = this.store.getSession(sessionId)
    // The conduct and the instructions are in the harness's prompt, so a
    // change to either boots it again. A master's standing rules are not:
    // they ride the conversation, and the harness stays up.
    if (promptPart(before?.threadRules) !== promptPart(threadRules)) {
      if (before?.status && LIVE_STATUSES.has(before.status)) {
        this.pendingReboot.add(sessionId)
      } else {
        await this.dropHandle(sessionId)
      }
    }
    // A master's standing rules stay unless the call names them: the options
    // dialog and an older client write the tune alone, and must not clear
    // them. An empty `standing` clears. Read after the wait above, so a save
    // of the rules that landed meanwhile is the one kept.
    const had = this.store.getSession(sessionId)?.threadRules?.standing
    const named = threadRules?.standing
    // His limit on the run plan stays unless the save names it: a window older than the field knows nothing of it.
    const standing = named ? (named.askPlan === undefined && had?.askPlan !== undefined ? { ...named, askPlan: had.askPlan } : named) : had
    const next = tidyThreadRules(standing ? { ...(threadRules ?? {}), standing } : threadRules)
    const was = before ? this.masterRules.effectiveOf(sessionId) : null
    this.writeThreadRules(sessionId, next)
    // The person changed a master's standing rules from the dialog: the master hears how they read now, with its next message at the latest.
    const now = this.masterRules.effectiveOf(sessionId)
    if (was && before?.isMaster && !sameStanding(was, now)) this.whisper(sessionId, masterEditNotice(now))
  }

  /** `batch_rules`' standing fields from the master itself (batch.ts rulesTool): laid on its own rules, the batch told. Answers the rules as its threads now obey them. */
  patchStanding(sessionId: string, patch: StandingPatch): EffectiveRules {
    const master = this.store.getSession(sessionId)
    if (!master) throw new Error(`unknown session: ${sessionId}`)
    const standing = patchStanding(master.threadRules?.standing, patch, this.masterRules.inheritedBy(sessionId))
    const { standing: _was, ...rest } = master.threadRules ?? {}
    this.writeThreadRules(sessionId, tidyThreadRules(standing ? { ...rest, standing } : rest))
    return this.masterRules.effectiveOf(sessionId)
  }

  /** The row's tune written, and every thread whose standing rules moved with it told (masterRules.ts change). */
  private writeThreadRules(sessionId: string, threadRules: SessionMeta['threadRules'] | null): void {
    this.masterRules.change(sessionId, () => {
      const next = this.store.updateSession(sessionId, { threadRules })
      if (next) this.notifyMeta(next)
    })
  }

  /** Change the thread's type mid-conversation. Persists the new identity
   *  (plan file for planning, orchestrator agent for orchestration), drops
   *  the handle so the harness reboots with the right system prompt, and —
   *  when the conversation is already underway — flags the thread so the
   *  next send carries the new type's instructions. */
  async retype(sessionId: string, threadType: ThreadType): Promise<void> {
    const meta = this.store.getSession(sessionId)
    // Subagents (parentId set) have no thread identity to change.
    if (!meta || meta.parentId || !meta.threadType || meta.threadType === threadType) return
    // A Work thread keeps to Work's types (work/scope.ts WORK_THREAD_TYPES).
    if (sessionScopeOf(meta) === 'work' && !WORK_THREAD_TYPES.includes(threadType)) throw new WorkRefused(notWorkTypeWords(`"${threadType}"`))
    await this.dropHandle(sessionId)
    const patch: Parameters<Store['updateSession']>[1] = { threadType }
    // Research owns the planPath slot outright — it is the report
    // destination, minted on entry and released on exit (a report path
    // must never masquerade as a plan for the next type).
    if (threadType === 'research') {
      patch.planPath = reportPathFor(this.reportsRootFor(meta), sessionId)
    } else if (threadType === 'project-plan') {
      // The project plan is one file per project or workspace, whatever thread writes it; a thread outside both keeps its own.
      patch.planPath = meta.projectId || meta.workspaceId ? projectPlanPathFor(meta.cwd) : ownProjectPlanPathFor(meta.cwd, sessionId)
    } else if (meta.planPath && (isReportPath(meta.planPath) || isProjectPlanPath(meta.planPath))) {
      patch.planPath = threadType === 'planning' ? planPathFor(meta.cwd, sessionId) : null
    } else if (threadType === 'planning' && !meta.planPath) {
      patch.planPath = planPathFor(meta.cwd, sessionId)
    }
    if (threadType === 'orchestration') patch.agentType = 'orchestrator'
    else if (meta.agentType === 'orchestrator') patch.agentType = 'implementer'
    // A still-untitled thread follows its type's placeholder title.
    if ((Object.values(THREAD_TITLES) as string[]).includes(meta.title)) {
      patch.title = THREAD_TITLES[threadType]
    }
    this.store.setRetyped(sessionId, this.store.hasUserText(sessionId))
    const next = this.store.updateSession(sessionId, patch)
    if (next) this.notifyMeta(next)
  }

  /** Live context usage from the session's harness, if it can report it: null when it cannot be asked (a turn
   *  running, no handle, no accounting), `{ failed: true }` when the harness was asked and did not answer, so the
   *  breakdown says a failed read apart from an empty one (a client from before the field reads it as null). */
  async contextUsage(sessionId: string): Promise<unknown> {
    // Never poke a streaming harness. Mid-turn control requests can't be
    // answered until the turn settles, and a queue of them at result time
    // can cost the stream its result message — wedging the thread on
    // "working" forever.
    const status = this.store.getSession(sessionId)?.status
    if (status === 'running' || status === 'starting') return null
    const handle = this.handles.get(sessionId)
    if (!handle?.contextUsage) return null
    try {
      return await handle.contextUsage()
    } catch {
      return { failed: true }
    }
  }

  /**
   * Once per boot: archive the root threads nobody ever wrote to, which a
   * New thread… once created on the host at the click (CLAUDE.md "Stability
   * 2"). Narrow on purpose: a placeholder title, no row in either event
   * file, nothing queued, idle, not pinned, not a master or a batch child,
   * a day old at least. Archive is reversible; the log line names the count.
   */
  async archiveEmptyThreads(now = Date.now()): Promise<number> {
    const swept = this.store.emptyRootThreads(now - EMPTY_THREAD_AGE_MS).filter(
      (meta) =>
        isPlaceholderTitleText(meta.title) &&
        meta.status === 'idle' &&
        !meta.pinned &&
        !meta.isMaster &&
        !meta.masterId &&
        !this.starting.has(meta.id) &&
        !this.handles.has(meta.id) &&
        (this.queues.get(meta.id)?.length ?? 0) === 0
    )
    for (const meta of swept) await this.setArchived(meta.id, true)
    if (swept.length > 0) console.log(`[sessions] archived ${swept.length} empty placeholder thread${swept.length === 1 ? '' : 's'}`)
    return swept.length
  }

  readonly masterArchive: MasterArchive

  /** Only clients that understand a confirmation reply opt in. Older callers
   * receive a plain refusal and cannot mistake a check for a successful archive. */
  async archiveRequest(params: { sessionId: string; archived: boolean; report?: boolean } & ArchiveOptions): Promise<ArchiveResult | null> {
    let result: ArchiveResult | null = null
    await this.setArchived(params.sessionId, params.archived, {
      ...params, reportResult: params.report ? value => { result = value } : undefined
    })
    return result
  }

  archivingMaster(id: string): boolean {
    return this.archiving.has(id)
  }

  async setArchived(sessionId: string, archived: boolean, opts: ArchiveOptions = {}): Promise<void> {
    const s = this.row(sessionId)
    if (s?.isMaster || opts.dormantExclude) return this.masterArchive.set(sessionId, archived, opts)
    return this.flipArchive(sessionId, archived)
  }

  // Keeping a copy must never veto the owner's archive or deletion, even if the resource host fails to load.
  private async keepResources(sessionId: string, master: boolean): Promise<void> {
    if (!this.resourceHost) return
    try {
      await (await this.resourceHost()).archive(sessionId, master)
    } catch {
      console.warn('[resources] Could not record outstanding files for thread', sessionId)
    }
  }

  private async flipArchive(sessionId: string, archived: boolean, dormant = false): Promise<void> {
    // Archiving a running thread is a Stop: the harness and every live
    // subagent get interrupted — dropHandle alone only mutes the handle,
    // leaving the turn (and the fleet) working on a shelved thread.
    if (archived) {
      // Until the archived bit is written the row reads live: the teardown must still treat it as gone (an unread
      // steer is not sent again, and the idle the drop writes starts nothing).
      this.archiving.add(sessionId)
      try {
        if (!dormant) await this.stopTree(sessionId)
        await this.dropHandle(sessionId, { orphan: true })
      } catch (err) {
        this.archiving.delete(sessionId)
        throw err
      }
    }
    if (archived) await this.keepResources(sessionId, !!this.row(sessionId)?.isMaster)
    if (!archived) await this.warmForUnarchive(sessionId)
    const restored = !archived && this.store.getSession(sessionId)?.archived === true
    const next = this.store.updateSession(sessionId, { archived })
    this.archiving.delete(sessionId)
    if (next) this.notifyMeta(next)
    // His Restore of a row Remove from queue or Archive took out: its cancelled record comes back as it was (a brief
    // with its send options, or a boot nudge with its time), never rebuilt from the transcript.
    if (!archived && this.reviveOwed(sessionId)) this.scheduler.schedule()
    // What an Archive held in its queue (a release it overtook) goes now, once, if the thread is at rest.
    else if (!archived && (this.queues.get(sessionId)?.length ?? 0) > 0) this.drainIfSettled(sessionId, false)
    else if (restored) this.sayKept(sessionId)
    // Its rows leave the hot file in the background; an unarchive moved
    // them back inside updateSession, before anything reads the thread,
    // and a long thread left its cold rows for the mover to clear.
    this.coldMover?.kick()
  }

  /** A Restore starts no turn: the thread says that a line was kept for it, once until anything else is written there.
   *  A quiet line never shows as a row, so nothing is said of it. */
  private sayKept(sessionId: string): void {
    if (!this.pendingReports.get(sessionId)?.some((r) => !r.quiet)) return
    const last = this.store.lastEvents(sessionId, 5).findLast((r) => r.event.type !== 'status')?.event
    if (last?.type === 'notice' && last.message === KEPT_WHILE_ARCHIVED) return
    this.append(sessionId, { type: 'notice', kind: 'harness', message: KEPT_WHILE_ARCHIVED })
  }

  /**
   * Ahead of an unarchive: a long thread's rows are copied back to the hot
   * file in chunks, the loop left free between them, so the flip inside
   * updateSession writes no payload. The thread stays archived and cold, and
   * whole in the cold file, until that flip. A thread that is short, hot
   * already or gone needs none of it.
   */
  private async warmForUnarchive(sessionId: string): Promise<void> {
    if (!this.store.getSession(sessionId)?.archived || this.store.coldRowCount(sessionId) <= UNARCHIVE_CHUNK) return
    for (let after = 0; ;) {
      const { lastSeq, done } = this.store.warmToHot(sessionId, after, UNARCHIVE_CHUNK)
      if (done) return
      after = lastSeq
      await yieldUntilIdle()
      // Unarchived or deleted meanwhile by another path: its rows are where that path put them.
      if (!this.store.getSession(sessionId)?.archived) return
    }
  }

  /** Moves archived threads' rows to the cold file; set by the server. */
  coldMover: { kick(): void } | null = null

  // ── moving a thread to another host (sessionMove.ts) ─────────────────

  /** A thread frozen for a move takes no input: no send, no queue, no harness. */
  private assertNotMoving(sessionId: string): void {
    const to = this.store.movingTo(sessionId)
    if (to) throw new Error('this thread is moving to another host; try again once it lands')
  }

  /** Why the subtree at rootId cannot move now, or null when it is at rest:
   *  nothing live or paused, no approval or question waiting, nothing
   *  queued, no report or pass pending, no harness starting. */
  moveBlocker(rootId: string, endJobs = false): string | null {
    const tree = this.sessionTree(rootId)
    if (tree.length === 0) return `unknown session: ${rootId}`
    for (const s of tree) {
      const who = s.id === rootId ? 'the thread' : `its subagent "${s.title}"`
      // Its own background jobs may end where the ask says so; a helper's never.
      const ends = endJobs && s.id === rootId
      if ((LIVE_STATUSES.has(s.status) && !(ends && s.status === 'watching')) || this.starting.has(s.id)) return `${who} is working; stop it or wait for it to finish`
      if (s.status === 'paused') return `${who} is paused; stop it first`
      // A command it started still runs after its turn (Codex keeps its harness for one): a move would kill it.
      // Asked of the driver alone: the registry's wider "holds its harness" also covers queued messages and a
      // settling turn, which have refusals of their own below.
      if (!ends && this.handles.get(s.id)?.holdsHarness?.() === true) return `${who} still runs a command; wait for it to end`
      if (this.pendingApprovals.get(s.id)?.size) return `${who} is waiting on an approval`
      if (this.queues.get(s.id)?.length) return `${who} has queued messages`
      // Its owed start lives on this host (`owed_starts`), and no move carries it.
      const owed = this.store.owedStart(s.id)
      if ((owed && owed.state !== 'cancelled') || this.kickoffs.has(s.id)) return `${who} is waiting to start; stop it or let it start first`
      if (this.pendingReports.get(s.id)?.length || this.passActive.has(s.id) || this.passPending.has(s.id) || this.draining.has(s.id))
        return `${who} is still settling its last turn`
      if (this.store.movingTo(s.id)) return 'the thread is already moving'
      // The host's own resume of a stop, or any continue, holds the thread: a move waits for it (the resumer, for its
      // part, claims no thread that is frozen for a move).
      if (this.nudging.has(s.id) || this.resumer.resuming(this.rootSessionOf(s.id))) return `${who} is being resumed after a usage limit; try again in a moment`
      // A prototype's looks are a row and pictures of this host that no move carries: the thread stays where he can see them.
      if (this.store.getSetting(looksRowKey(s.id))) return `${who} has pinned looks, and looks stay on the computer that pinned them`
      // An attempt and its scratch folder are this host's run's (modelTests/fence.ts).
      if (isTrial(s.id)) return `${who} is a model-test attempt, which stays on the computer that runs it`
    }
    return null
  }

  /** The subtree's ids, root first, as the registry sees them. */
  treeIds(rootId: string): string[] {
    return this.sessionTree(rootId).map((s) => s.id)
  }

  /** The Work mount checks a stand-in against this host and the job’s home. */
  withJobLinks?: <T>(row: WorkspaceMeta, run: () => T | Promise<T>) => Promise<T>
  jobGuidance?: Pick<import('./work/home/guidance').StandInGuidance, 'prepare' | 'changed'>
  /** `run` is told when the home gave no answer (`missing`); the settings it reads then are the unanswered ones. */
  withJobSettings?: <T>(row: WorkspaceMeta, run: (missing?: Error) => T | Promise<T>, waitMs?: number) => Promise<T>
  /** The job of a code thread a job's thread started, where this computer can name it (work/scope.ts `markedJob`); set by Work's scope part. */
  markedJob?: (session: SessionMeta) => WorkspaceMeta | null
  /** Such a thread's start, for a job that lives elsewhere: inside the home's settings while the home says its repo is still linked (work/home/calls.ts). */
  withMarkedJob?: <T>(session: SessionMeta, job: WorkspaceMeta, run: () => T | Promise<T>) => Promise<T>
  /** Whether the home of such a thread's job says its repo is still linked, now. */
  confirmMarked?: (session: SessionMeta, job: WorkspaceMeta) => Promise<boolean>
  checkStandIn?: (row: WorkspaceMeta) => Promise<void>
  /** Whether one kind of thread is on for this job now, read at its home (work/oneKind.ts): on unless he turned it off,
   *  a silent home its last word. Absent (Work not mounted): no thread is the one kind. */
  oneKindAt?: (job: WorkspaceMeta) => Promise<boolean>
  /** The same, as the host last knew it, without waiting (work/ctx.ts); absent: off. */
  oneKindNow?: (jobId: string) => boolean
  /** A stand-in heard its job's home answer its settings (home/calls.ts): every such answer is its last word on the
   *  switch, whatever the answer was asked for. */
  oneKindHeard?: (jobId: string, on: boolean) => void
  /** The job of a plain thread's repo where another computer keeps it: asks its home, and answers why its tools do not
   *  work here yet, or null (work/home/plainHere.ts). Unset: this computer stands in for no job. */
  plainJobHere?: (workspaceId: string, far?: PlainFar) => Promise<PlainBlock | null>
  /** Asks again for the job a thread here still waits for (work/home/lateJob.ts); it settles once it is answered or refused. */
  lateJobHere?: (sessionId: string) => Promise<void>
  /** A thread that waits for its job was made: the asks begin. */
  lateJobKept?: () => void
  /** `code`: it checks a job's code thread that lands without its job, and tells a thread which jobs its move ended. */
  projectMovePeer?: (id: string) => { name: string; allowed: boolean; relay: boolean; code?: boolean }
  /** Whether a start by this thread into a repo of its job carries the job there (`kindLive`), as a start on another computer asks. */
  kindLiveOf(sessionId: string): Promise<boolean> {
    return this.kindLiveNow(sessionId)
  }
  /** Why a thread of a job may not use this computer's screen, or null (work/scope.ts); absent while Work is not mounted. */
  mayUseScreen?: (sessionId: string) => Promise<string | null>
  projectSites?: Pick<import('./work/repoOpen').JobRepos, 'birth' | 'confirm' | 'confirmKey' | 'departure' | 'arrival' | 'homeOf'>
  prepareRepoTools?: (sessionId: string) => Promise<void>
  checkOpenedRepo?: (session: SessionMeta) => Promise<void>

  /**
   * Work's say on a move (work/peer.ts sets it). A Work thread keeps its
   * scope across a move, so it goes only to a host that will keep it one:
   * `refusal` asks the destination, which a build from before Work cannot
   * answer. Unset (Work's part did not start), no Work thread moves.
   */
  workMove: {
    refusal(to: string, root: SessionMeta): Promise<string | null>
    /** Whether `to` is a worker, which takes a job's code thread without its job and nothing the thread read of one. */
    codeOnly?(to: string): Promise<boolean>
  } | null = null

  /** The frozen threads that leave for a worker, by root: how each goes there without its job. */
  private readonly bareMoves = new Map<string, BareMove>()
  leavesBare(rootId: string): BareMove | undefined {
    return this.bareMoves.get(rootId)
  }

  /**
   * How a frozen tree may go to `to`: `bare` for a worker, a refusal in words, or neither for a move that takes the
   * thread's job with it. A worker keeps nothing of a job: the mark of a job's code thread goes there by its home's own
   * ids with no sector, and a tree whose log holds something the thread read of the job stays (bareMove.ts).
   */
  private async judgeMove(tree: SessionMeta[], to: string, opts: FreezeOptions): Promise<{ refusal?: string | null; bare?: BareMove }> {
    const root = tree[0]
    const gate = this.workMove
    const peer = this.projectMovePeer?.(to)
    const name = peer?.name ?? to
    const project = projectThread(root)
    const work = tree.some((s) => sessionScopeOf(s) === 'work')
    let sector = root.linkFrom?.projectSector ?? markedWireJob(this.scopeFacts(), root)?.sector
    // A pull while its repo was still being cloned here kept no row of its job: the job's home is asked for them again.
    if (marked(root) && !project && !sector && root.linkFrom!.host !== hostOf(this.scopeFacts())) {
      await this.linkPull?.(root.linkFrom!.host).catch(() => null)
      sector = markedWireJob(this.scopeFacts(), root)?.sector
    }
    if (marked(root) && !project && (!sector || ONE_KIND_WITHHELD.includes(sector))) return { refusal: sector ? 'the threads of its job stay on their computer.' : 'this computer cannot name its job.' }
    if (opts.bare || (!peer?.relay && (await gate?.codeOnly?.(to)))) {
      if (work) return { refusal: `${name} is a worker, and a job's threads go there only from its repos.` }
      if (sector && ONE_KIND_WITHHELD.includes(sector)) return { refusal: 'the threads of its job stay on their computer.' }
      const off = opts.staysOff?.(tree.map((s) => s.id))
      if (off) return { refusal: `${off}.` }
      return { bare: { home: project ? await this.projectSites!.homeOf(root) : null } }
    }
    if (marked(root) && !project) return peer?.code ? {} : { refusal: `Update Docket on ${name} before a job's thread moves there.` }
    if (!work && !project) return {}
    if (peer && !peer.allowed && tree.some((s) => projectPressRequired(s) || s.farStarter === 'project')) return { refusal: `Update Docket on ${name} and use one of your own computers.` }
    // The box checks both ends. Import asks the home before it takes any rows.
    if (peer?.relay && tree.some((s) => projectPressRequired(s) || s.farStarter === 'project')) return {}
    return { refusal: await gate!.refusal(to, root) }
  }

  /** Check the subtree is at rest and freeze it toward `to` in the same tick,
   *  then let go of its idle harnesses (a frozen thread spawns none). A tree
   *  with a Work thread in it is frozen, then asked about: the destination
   *  must say it keeps Work threads, or the freeze lifts and the move is
   *  refused by name. An older host would otherwise take the rows, drop the
   *  `scope` column it lacks, and run the thread as a code thread. */
  async freezeForMove(rootId: string, freeze: (ids: string[]) => void, opts: FreezeOptions = {}): Promise<string[]> {
    const blocker = this.moveBlocker(rootId, opts.endJobs)
    if (blocker) throw new Error(blocker)
    const tree = this.sessionTree(rootId)
    const ids = tree.map((s) => s.id)
    const root = tree[0]
    const strays = tree.some((s) => marked(s) && (!marked(root) || s.linkFrom!.host !== root.linkFrom!.host || s.linkFrom!.workspaceId !== root.linkFrom!.workspaceId || projectThread(s) !== projectThread(root)))
    if (strays) throw new WorkRefused("refused: this thread stays here: a thread a job's thread started is among its helpers and stays on its host.")
    if (!this.workMove && tree.some((s) => sessionScopeOf(s) === 'work' || projectThread(s)))
      throw new WorkRefused("refused: this host cannot check that the other host keeps a job's thread in its job; the thread stays here.")
    this.bareMoves.delete(rootId)
    freeze(ids)
    const to = this.store.movingTo(rootId)
    let said: { refusal?: string | null; bare?: BareMove }
    const jobs = opts.endJobs ? this.jobsOf(rootId) : []
    try {
      said = to ? await this.judgeMove(tree, to, opts) : { refusal: tree.some((s) => marked(s) || sessionScopeOf(s) === 'work') ? 'the move names no host' : null }
      if (!said.refusal && jobs.length && !this.projectMovePeer?.(to!)?.code) said = { refusal: `Docket on ${this.projectMovePeer?.(to!)?.name ?? to} is older and could not tell the thread which of its jobs ended; update it.` }
    } catch (err) {
      said = { refusal: err instanceof Error ? err.message : String(err) }
    }
    if (said.refusal) {
      this.store.thawMove(ids)
      this.thawed(ids)
      throw new WorkRefused(`refused: this thread stays here: ${said.refusal}`)
    }
    if (said.bare) this.bareMoves.set(rootId, said.bare)
    if (jobs.length) this.store.setSetting(ENDED_JOBS + rootId, JSON.stringify(jobs))
    // The threads it leaves here keep its line, as a delete's do: its rows go with it.
    this.keepLines(this.store.listSessions(), rootId)
    for (const id of ids) await this.dropHandle(id)
    // A child removed from the queue (its start cancelled) owes nothing the move can carry: the start is dropped and the
    // row goes as archived and idle, so a Restore there brings back an idle thread. One that still holds queued words
    // never gets here (`moveBlocker`).
    for (const s of tree) {
      if (this.store.owedStart(s.id)?.state !== 'cancelled') continue
      this.store.putOwedStart(s.id, null)
      if (this.store.getSession(s.id)?.status === 'queued') this.store.updateSession(s.id, { status: 'idle' })
    }
    return ids
  }

  /** The background jobs a thread watches, by name: what its harness ends with. */
  private jobsOf(id: string): string[] {
    const tasks = (this.watching.get(id) ?? []).filter((t) => !t.foreground)
    return (tasks.length ? tasks : this.runsInFlight.items(id, Date.now(), 0)).map((t) => t.command?.trim() || t.label)
  }

  endedJobs(rootId: string): string[] {
    return JSON.parse(this.store.getSetting(ENDED_JOBS + rootId) ?? '[]') as string[]
  }

  /** Tells a thread which background jobs its move ended, where it goes on now: there, or here when the move failed. */
  private tellEnded(id: string, moved: boolean): void {
    const jobs = this.endedJobs(id)
    if (!jobs.length) return
    this.store.setSetting(ENDED_JOBS + id, null)
    void this.send(id, endedJobsNudge(jobs, moved), { by: APP_WROTE }).catch((err: unknown) => console.error(`[sessions] ${id}: not told which jobs its move ended: ${whyOf(err)}`))
  }

  /** The thread left for `to`: forget it here the way delete() does, and
   *  tell clients where it went before they hear it was removed. */
  async departed(rootId: string, ids: string[], to: string): Promise<void> {
    this.bareMoves.delete(rootId)
    this.store.setSetting(ENDED_JOBS + rootId, null)
    for (const id of ids) {
      this.dropLateJob(id)
      await this.dropHandle(id)
      this.queues.delete(id)
      this.store.putSavedQueue(id, null)
      this.handing.delete(id)
      this.passPending.delete(id)
      this.passActive.delete(id)
      this.stopping.delete(id)
      this.store.setSetting(`${STOP_MARK}${id}`, null)
      this.store.setSetting(`${LINE_PREFIX}${id}`, null)
      this.stopBooting.delete(id)
      this.pendingReboot.delete(id)
      this.kindReboot.delete(id)
      this.pendingApprovals.delete(id)
      this.dropHeldQuestions(id)
      this.lastActivity.delete(id)
      this.activities.delete(id)
      this.phases.delete(id)
      this.sleptLines.delete(id)
      this.compacting.delete(id)
      this.compactionTimes.delete(id)
      this.firstContexts.delete(id)
      this.thrashing.delete(id)
      this.todoFolds.delete(id)
      this.warming.delete(id)
      this.folds.delete(id)
      this.foldDirty.delete(id)
      this.pendingGoals.delete(id)
      this.liveContexts.delete(id)
      this.toolHolds.delete(id)
      this.forgetRuns(id)
    }
    // Its stops went with it (limitMove.ts): the resumer forgets them here.
    this.resumer.reload(ids)
    for (const l of this.movedListeners) l(rootId, ids, to)
    for (const id of ids) this.turnsCompleted.delete(id)
    for (const l of this.removedListeners) l(ids, true)
    for (const id of ids) this.subscribers.delete(id)
  }

  /** A thread landed here from another host: load its folds and announce it. */
  arrived(ids: string[]): void {
    // A stop that came with it is on the books here, his (limitMove.ts lands it so).
    this.resumer.reload(ids)
    // One kind of thread: the stamp does not travel (a job's row has another id here), so each takes this host's, by
    // the birth rule. A fault leaves it the older walled kind until the next boot's backfill.
    try {
      this.stampFromBefore(ids)
      for (const id of ids) {
        const moved = this.store.getSession(id)
        if (moved) this.recordPlainJob(moved)
      }
    } catch (err) {
      console.error(`[sessions] one kind of thread: stamping arrived threads failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    for (const id of ids) {
      const fold = this.store.getFold(id)
      if (fold) this.folds.set(id, fold)
      else this.folds.delete(id)
      this.todoFolds.delete(id)
      this.warming.delete(id)
      const meta = this.store.getSession(id)
      if (meta?.context) this.liveContexts.set(id, meta.context)
    }
    // A stop that came with it is his here (limitMove.ts): the row says the host does not resume it, and its stamp
    // no longer reads as on its way.
    for (const id of ids) {
      if (!this.resumer.rowOf(id) || !this.storedContinuableError(id)) continue
      this.markResume(id, null)
      this.append(id, { type: 'notice', kind: 'limit', message: MOVED_STOP_WORDS })
    }
    for (const id of ids) {
      const meta = this.store.getSession(id)
      if (!meta) continue
      // A job's code thread that came without its job: a worker keeps it so, and any other computer asks for the job again.
      if (marked(meta) && !projectThread(meta)) {
        const job = isWorker() ? null : markedWireJob(this.scopeFacts(), meta)
        if (job) this.keepLateJob(meta, { sector: job.sector, why: 'it moved here, and its job is asked for again' })
        else if (isWorker()) this.holdNotice(id, `${PLAIN_BLOCK_LEAD}${noJobWords('this computer', ON_WORKER)}`)
        if (this.plainFolderOf(id)) this.holdNotice(id, MOVED_FOLDER)
      }
      this.notifyMeta(meta)
      this.tellEnded(id, true)
    }
  }

  /** A freeze lifted with the thread still here: clients see it as it was. */
  thawed(ids: string[]): void {
    for (const id of ids) {
      this.bareMoves.delete(id)
      const meta = this.store.getSession(id)
      if (meta) this.notifyMeta(meta)
      this.tellEnded(id, false)
    }
  }

  onMoved(listener: MovedListener): () => void {
    this.movedListeners.add(listener)
    return () => this.movedListeners.delete(listener)
  }

  /** Before a tree goes, deleted or moved: each thread it leaves behind that one of its threads started keeps whether a routine stood
   *  above that starter (work/scope.ts `routineMayRun`), so a deleted master costs its threads no read. */
  private keepLines(all: readonly SessionMeta[], sessionId: string): void {
    const going = new Set([sessionId])
    for (let size = 0; size !== going.size; ) {
      size = going.size
      for (const s of all) if (s.parentId && going.has(s.parentId)) going.add(s.id)
    }
    for (const s of all) {
      if (going.has(s.id) || !s.startedBy || !going.has(s.startedBy)) continue
      const line: KeptLine = routineMayRun(this.scopeFacts(), s.startedBy) ? 'routine' : 'clean'
      this.store.setSetting(`${LINE_PREFIX}${s.id}`, line)
    }
  }

  async delete(sessionId: string): Promise<void> {
    // Same Stop-first rule as archive: interrupt the whole subtree while
    // the rows still exist, so no harness keeps executing (or spawning)
    // against a thread that is about to be gone.
    this.deleting.add(sessionId)
    try {
      await this.stopTree(sessionId)
    } finally {
      this.deleting.delete(sessionId)
    }
    this.queues.delete(sessionId)
    this.passPending.delete(sessionId)
    this.passActive.delete(sessionId)
    const all = this.store.listSessions()
    const root = all.find((s) => s.id === sessionId)
    if (root) await this.keepResources(sessionId, !!root.isMaster)
    if (root) this.keepLines(all, sessionId)
    const ids = this.store.deleteSessionTree(sessionId)
    this.store.clearResumeAfterBoot(ids)
    this.store.setSetting(masterDeclinedKey(sessionId), null)
    // A successor deleted before its first message leaves no pick for a later thread of the same id.
    this.store.setSetting(SUCCESSOR_PREFIX + sessionId, null)
    this.store.setSetting(HANDOVER_PREFIX + sessionId, null)
    for (const id of ids) {
      await this.dropHandle(id)
      this.stopping.delete(id)
      this.store.setSetting(`${STOP_MARK}${id}`, null)
      this.stopBooting.delete(id)
      this.pendingReboot.delete(id)
      this.kindReboot.delete(id)
      this.pendingApprovals.delete(id)
      this.dropHeldQuestions(id)
      this.subscribers.delete(id)
      this.lastActivity.delete(id)
      this.activities.delete(id)
      this.phases.delete(id)
      this.sleptLines.delete(id)
      this.compacting.delete(id)
      this.todoFolds.delete(id)
      this.warming.delete(id)
      this.folds.delete(id)
      this.foldDirty.delete(id)
      this.pendingGoals.delete(id)
      this.liveContexts.delete(id)
      this.toolHolds.delete(id)
      this.forgetRuns(id)
      this.notices.delete(id)
      this.jobHolds.delete(id)
      this.revived.delete(id)
      this.floorNotes.delete(id)
      this.kindNotes.delete(id)
      this.kindTextTried.delete(id)
      this.notesReminded.delete(id)
      this.turnCommitted.delete(id)
      this.turnNoted.delete(id)
      this.turnPosted.delete(id)
      this.quietReplies.forget(id)
      this.notesDue.delete(id)
      this.notesReminderSent.delete(id)
      this.lastNotesAt.delete(id)
      this.lastNotesReminderAt.delete(id)
      this.notesStreaks.delete(id)
      this.notedDecisions.delete(id)
      // Per-turn and per-spawn facts that outlive a turn but not the thread (sessions-leak.test.ts).
      if (this.store.getSetting(QUIET_AWAY_PREFIX + id) !== null) this.store.setSetting(QUIET_AWAY_PREFIX + id, null)
      this.setUnreported(id, false)
      this.unreportedIds.delete(id)
      for (const facts of [this.awayToldAs, this.halts, this.lastUserSeq, this.outputs, this.pendingTitles, this.plainTold, this.spawnedWith, this.steerEra, this.turnBy]) facts.delete(id)
      const meta = all.find((s) => s.id === id)
      if (meta) removeMirror(this, meta) // mirrors die with the thread
      if (meta) sweepThreadAttachments(meta) // and so do its uploaded attachments
    }
    await removePages(ids) // and so do the agent's HTML pages
    // The journal never dangles into a missing plan file.
    if (root?.threadType === 'planning' && root.projectId) {
      const cwd = this.store.getProject(root.projectId)?.cwd
      if (cwd) await appendJournal(cwd, `plan "${root.title}" thread deleted`)
    }
    for (const id of ids) this.turnsCompleted.delete(id)
    for (const id of ids) this.plainBlocks.delete(id)
    for (const l of this.removedListeners) l(ids)
    for (const id of ids) unmarkTrial(id)
  }

  /** Change approval policy; the harness restarts (with resume) on next send. */
  async setPermission(sessionId: string, permission: SessionMeta['permission']): Promise<void> {
    await this.dropHandle(sessionId)
    const next = this.store.updateSession(sessionId, { permission })
    if (next) this.notifyMeta(next)
  }

  async restart(sessionId: string): Promise<void> {
    await this.dropHandle(sessionId)
    const next = this.store.updateSession(sessionId, {
      status: 'idle',
      busySince: null,
      pausedAt: null,
      frozenActiveElapsed: null
    })
    this.store.clearResumeAfterBoot([sessionId])
    if (next) this.notifyMeta(next)
  }

  /** The Continue button on an errored thread: the user fixed what killed
   *  the turn (switched accounts on a session limit), so settle the shown
   *  errors, reboot the harness (resume keeps the conversation), and tell
   *  it to pick the work back up. Errored subagents continue first, so an
   *  orchestrator wakes to a fleet that is already moving again. `run`
   *  restarts every one of them on another model or effort first. */
  /** `compactFirst`: the requested thread compacts before its continue (the failure card's Compact and retry).
   *  `only`: the host's own resume (limitResume.ts) continues these failed threads and no other: never a sibling whose
   *  clock still runs, a thread the person stopped, or a root that only waits. */
  async continueRun(
    sessionId: string,
    /** The nudge's reason; per thread when a host resume continues threads stopped for different reasons. */
    reason?: string | ((sessionId: string) => string),
    run?: RunSettings,
    /** `still`: asked of each target before its harness boots and again before its nudge; false leaves that thread as it is.
     *  `failed`: told of each target whose continue threw, with its error, for a caller that answers per thread (the
     *  throw at the end names none). `holding`: the caller already holds these threads' place in the continue queue
     *  (`holdingNudge`), so their continue does not wait on it again. `asked`: each thread's count of his stops and
     *  pauses when the continue was asked for, from a caller that was asked before it got here (a batch); else it is
     *  read now, for the whole tree at once. */
    opts?: {
      compactFirst?: boolean
      only?: ReadonlySet<string>
      still?: (sessionId: string) => boolean
      failed?: (sessionId: string, error: unknown) => void
      holding?: ReadonlySet<string>
      asked?: ReadonlyMap<string, number>
      /** Told of each target the moment its harness accepted the nudge. */
      sent?: (sessionId: string) => void
      /** The model a target's nudge goes on, when not the row's: its own harness boots on it, and the row says it only
       *  once the nudge is in. */
      model?: (sessionId: string) => string | null
    }
  ): Promise<string[]> {
    const tree = this.sessionTree(sessionId)
    if (tree.length === 0) return []
    // Read before anything is awaited: a Stop of a later target while an earlier one boots must still end that target's continue.
    const asked = new Map(tree.map((session) => [session.id, opts?.asked?.get(session.id) ?? this.haltsOf(session.id)]))
    const only = opts?.only
    // An explicit Continue, whoever pressed it, takes these threads off the host's hands: a host resume in flight sends nothing after it.
    if (!only) this.resumer.halted(tree.map((session) => session.id))
    const affected = tree.filter((session) => this.canContinueError(session) && !session.archived && (!only || only.has(session.id)))
    if (affected.length === 0) return []

    const affectedIds = new Set(affected.map((session) => session.id))
    const depth = new Map<string, number>()
    for (const session of tree) {
      let value = 0
      let cursor = session
      while (cursor.parentId) {
        value++
        const parent = tree.find((candidate) => candidate.id === cursor.parentId)
        if (!parent) break
        cursor = parent
      }
      depth.set(session.id, value)
    }
    // Failed descendants restart first. The requested session also wakes
    // when only its descendants failed, so an orchestrator resumes with its
    // fleet already moving.
    const targets = tree
      .filter((session) => affectedIds.has(session.id) || (!only && session.id === sessionId))
      .sort((a, b) => (depth.get(b.id) ?? 0) - (depth.get(a.id) ?? 0))
    const failures: unknown[] = []
    // The threads whose nudge went out: a host resume keeps the stop of one that did not get it.
    const nudged: string[] = []
    for (const target of targets) {
      try {
        const sent = await this.continueErroredSession(
          target.id,
          affected.some((session) => session.parentId === target.id),
          typeof reason === 'function' ? reason(target.id) : reason,
          run,
          target.id === sessionId && opts?.compactFirst === true,
          opts?.still,
          opts?.holding?.has(target.id) === true,
          asked.get(target.id),
          opts?.model?.(target.id) ?? undefined
        )
        if (sent) {
          nudged.push(target.id)
          // The harness took the nudge: the account the last check held is the first request's, whatever the picture
          // says of it before that request goes (`freezeHold`).
          if (this.heldRoutes.has(target.id)) this.limits?.freezeHold?.(target.id)
          opts?.sent?.(target.id)
        }
      } catch (error) {
        failures.push(error)
        opts?.failed?.(target.id, error)
      }
    }
    if (failures.length > 0) {
      // The threads nudged before the throw ride on the error, for the caller that answers per thread.
      throw Object.assign(new AggregateError(failures, `failed to continue ${failures.length} session(s)`), { nudged })
    }
    return nudged
  }

  async continueAllErrors(by: { owner: boolean } = { owner: true }): Promise<SessionBatchResult> {
    // A tree he paused is left out by the one admission: his Resume of it is its way on.
    const roots = this.list().filter(
      (session) => !session.parentId && !session.archived && session.treeCanContinue && this.restartRefusal(session.id) === null
    )
    return this.runRootBatch(roots, (root) => {
      // A Continue of every tree: a host resume in flight sends nothing after it.
      this.admitRestart(root.id)
      this.tookOver(root.id, by)
      return this.continueRun(root.id).then(() => {})
    })
  }

  /** Pause every root that still has live work. */
  async pauseAllRunning(): Promise<SessionBatchResult> {
    const roots = this.list().filter(
      (session) => !session.parentId && !session.archived && session.treeHasLiveWork
    )
    return this.runRootBatch(roots, (root) => this.pauseRun(root.id))
  }

  async resumeAllPaused(): Promise<SessionBatchResult> {
    const roots = this.list().filter(
      (session) => !session.parentId && !session.archived && session.treeHasPaused
    )
    // His stops and pauses of every thread, read once as he presses: a Pause in the seconds the Resume takes holds.
    const asked = new Map(this.halts)
    return this.runRootBatch(roots, (root) => this.resumePausedRun(root.id, asked))
  }

  /** One action over the given threads (each through its root, once), at
   *  most four calls in flight, every id answered: the menus' Pause all,
   *  Resume all, Stop all and Archive done. Resume covers a paused tree;
   *  Stop interrupts a running or waiting one; Archive stops first, as a
   *  single archive does. No resource cleanup runs here: a batch archive
   *  never deletes anything (I R15); a thread's resources are removed only
   *  from its Resources, by name. */
  async batch(
    action: SessionBatchAction,
    ids: readonly string[],
    options: { owner?: boolean } = {}
  ): Promise<SessionBatchResult> {
    if (action === 'continueLimit' || action === 'continueAsFallback') return this.batchStops(ids, action === 'continueAsFallback', { owner: options.owner ?? true })
    // A Resume of many reads his stops and pauses of every thread once, as he presses (`resumePausedRun`).
    const asked = action === 'resume' ? new Map(this.halts) : undefined
    return runSessionBatch(action, ids, {
      rootOf: (id) => this.rootSessionOf(id),
      run: (what, rootId) => {
        switch (what) {
          case 'pause':
            return this.pauseRun(rootId)
          case 'resume':
            return this.resumePausedRun(rootId, asked)
          case 'stop':
            // Stop on a queued root is "Remove from queue" (interrupt's own rule).
            return this.stopRun(rootId)
          case 'unqueue':
            // He confirmed "remove from the queue" for this one, and nothing more: it throws when the thread has started.
            this.leaveQueueOnly(rootId)
            return Promise.resolve()
          case 'archive':
            return this.setArchived(rootId, true)
          default:
            return Promise.resolve()
        }
      }
    })
  }

  /** The limits strip's two presses over many threads: each tree once, four at a time, and an answer for every
   *  thread given, not for its root: three stopped siblings of one master are "Resumed 3", and the one that could
   *  not go on is named itself. */
  private async batchStops(ids: readonly string[], fallback: boolean, by: { owner: boolean }): Promise<SessionBatchResult> {
    const attempted = [...new Set(ids)]
    // His stops and pauses of each thread as the press arrives, before the batch waits on anything: a Stop that lands
    // while another tree goes first, or in the tick before this one is judged, still ends its press.
    const asked = new Map(attempted.map((id) => [id, this.haltsOf(id)]))
    const outcomes = new Map<string, string | null>()
    await runSessionBatch(fallback ? 'continueAsFallback' : 'continueLimit', attempted, {
      rootOf: (id) => this.rootSessionOf(id),
      run: async (_what, rootId, given) => {
        for (const [id, refusal] of await this.continueStops(rootId, given, fallback, by, asked)) outcomes.set(id, refusal)
      }
    })
    const failed = attempted.flatMap((id) => {
      const refusal = outcomes.get(id)
      return refusal === null ? [] : [{ sessionId: id, error: refusal ?? 'unknown thread' }]
    })
    return { attempted, succeeded: attempted.filter((id) => outcomes.get(id) === null), failed }
  }

  /** The limits strip's two presses on one tree (src/shared/limitStrip.ts): of the threads given, those stopped on
   *  a usage limit go on, as they are or, the Fable ones, as Opus 5.6 at the effort and context they had. Answers
   *  each thread given: null when its harness accepted the nudge, else why not.
   *  The host judges again what the strip showed, since a press can be stale. Resume all takes a thread only while
   *  its model has room the host can vouch for; Resume as Opus only a Fable thread, while Fable has none and
   *  Opus 5.6 has some. Both are asked again before the harness boots and before the nudge. The threads are judged
   *  and claimed in one step, before anything is awaited, and the claim is the continue queue itself
   *  (`holdingNudge`), held through the boot and the nudge: no other continue
   *  of a thread, his own Continue or another press, runs between them, and a tree the host is resuming itself is
   *  left to it. A press is a Continue for the threads it takes, and for no other: those stops are his now and off
   *  the resumer's hands (a sibling or a child he did not pick keeps the resume the host owes it), and his own
   *  press starts the night's count over.
   *  His Stop or Pause during the press ends it: nothing more is changed or sent (`haltsOf`), and so does a change
   *  of the thread's model from elsewhere. As Opus 5.6, the nudge's own harness boots on it and the row says so only
   *  once the nudge is in; one that did not go in leaves the row as it was, with the limit it stopped on and the stop
   *  his, as any stop his Continue took. "Resumed on Opus 5.6" is written only for a nudge that went. */
  private async continueStops(
    rootId: string,
    given: readonly string[],
    fallback: boolean,
    by: { owner: boolean },
    /** His stops and pauses of each thread when the press arrived (`batchStops`). */
    asked: ReadonlyMap<string, number>
  ): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>()
    const askedOf = (id: string): number => asked.get(id) ?? this.haltsOf(id)
    const hostResuming = this.resumer.resuming(rootId)
    /** Whether the thread may go on this way now; asked of the model it is on, or was on before the move. */
    const roomRefusal = (meta: SessionMeta, model: string | null | undefined): string | null => {
      const asWas = { ...meta, model: model ?? meta.model }
      const room = this.roomNow(asWas)
      if (!fallback) return room === true ? null : 'its model has no room yet'
      if (!isFableModel(asWas.provider, asWas.model)) return 'not a Fable thread'
      if (room === true) return 'Fable has room again'
      return this.canFallBack(asWas) ? null : 'Opus 5.6 has no room now'
    }
    const refusalOf = (id: string): string | null => {
      const meta = this.row(id)
      if (!meta || meta.archived || !this.canContinueError(meta) || stopWhyOf(this.folds.get(id)?.failure) !== 'limit') return 'not stopped on a usage limit'
      // The one admission: a tree he paused is his to Resume; the strip neither takes its stop nor touches its count.
      const paused = this.restartRefusal(id)
      if (paused) return paused
      if (hostResuming || this.nudging.has(id)) return 'already resuming'
      if (this.haltsOf(id) !== askedOf(id)) return 'stopped since the press'
      return roomRefusal(meta, meta.model)
    }
    for (const id of given) out.set(id, refusalOf(id))
    const picked = given.filter((id) => out.get(id) === null)
    if (picked.length === 0) return out
    // Judged and claimed with nothing awaited between: from here to the end no other continue of these threads runs.
    await this.holdingNudge(picked, async () => {
      if (by.owner) for (const id of picked) this.resumer.heard(id)
      this.resumer.halted(picked)
      // The stop each continue is for, and the thread as it stood: a newer failure is a new stop, and nothing more of
      // this press touches it.
      const before = new Map(
        picked.map((id) => [
          id,
          { gen: this.failureGen.get(id) ?? 0, halts: askedOf(id), words: this.wordsOf(id), model: this.row(id)?.model ?? null, failure: this.folds.get(id)?.failure ?? null }
        ])
      )
      /** No newer failure owns the thread. */
      const sameStop = (id: string): boolean => (this.failureGen.get(id) ?? 0) === before.get(id)?.gen
      /** The press's claim: no new turn has come in since (his message, a parent's). An ended claim delivers nothing and
       *  restores nothing. */
      const claimed = (id: string): boolean => this.wordsOf(id) === before.get(id)?.words
      /** The stop is the one pressed, still claimed, and he has not stopped or paused the thread since. */
      const same = (id: string): boolean => !this.closed && sameStop(id) && claimed(id) && this.haltsOf(id) === before.get(id)?.halts
      /** `same`, the thread is here on the model it had, and the way on is still open. */
      const open = (id: string): boolean => {
        const meta = this.row(id)
        if (!same(id) || !meta || meta.archived) return false
        // A model changed from elsewhere is no thread this press judged: it goes no further.
        if (meta.model !== before.get(id)?.model) return false
        return roomRefusal(meta, meta.model) === null
      }
      const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
      const threw = new Map<string, string>()
      // Each goes on the account the host can vouch for, held as its route for the gateway's pick while it goes, as the
      // host's own resume does (`takeVouchedAccount`, `holdRoute`); as Opus 5.6, on that model's account.
      for (const id of picked) this.takeVouchedAccount(id, fallback ? FABLE_FALLBACK_MODEL : undefined)
      // The threads whose harness accepted the nudge: `continueRun`'s answer, or what rides on its throw. As Opus 5.6,
      // the nudge's own harness boots on it, and the row says so only once the nudge is in.
      const sent = new Set(
        await this.continueRun(rootId, fallback ? resumeReason('fallback', null) : undefined, undefined, {
          only: new Set(picked),
          holding: new Set(picked),
          asked,
          // And room on the very route it will take: the held account, for Resume all as for Resume as Opus.
          still: (id) => {
            const meta = this.row(id)
            return open(id) && !!meta && this.routeStill(fallback ? { ...meta, model: FABLE_FALLBACK_MODEL } : meta)
          },
          model: () => (fallback ? FABLE_FALLBACK_MODEL : null),
          failed: (id, error) => threw.set(id, words(error))
        }).catch((error: unknown) => (error as { nudged?: string[] }).nudged ?? [])
      )
      for (const id of picked) {
        if (sent.has(id)) {
          if (fallback) {
            const fall = this.store.fableFall(id)
            this.append(id, { type: 'notice', kind: 'limit', message: fall ? fallWords(RESUMED_ON_OPUS_WORDS, fall) : RESUMED_ON_OPUS_WORDS })
          }
          continue
        }
        // No nudge went: the row is as it was, Fable and the limit it stopped on, and the stop is his, as any stop his
        // Continue took, so the host never resumes it behind a Stop that came meanwhile.
        this.releaseHeldRoute(id)
        out.set(id, threw.get(id) ?? 'the thread moved on before it could resume')
      }
    })
    return out
  }

  private async runRootBatch(
    roots: SessionMeta[],
    action: (root: SessionMeta) => Promise<void>
  ): Promise<SessionBatchResult> {
    const attempted = [...new Set(roots.map((root) => root.id))]
    const settled = await Promise.allSettled(
      attempted.map((id) => action(roots.find((root) => root.id === id)!))
    )
    const succeeded: string[] = []
    const failed: SessionBatchResult['failed'] = []
    settled.forEach((result, index) => {
      const sessionId = attempted[index]
      if (result.status === 'fulfilled') succeeded.push(sessionId)
      else {
        failed.push({
          sessionId,
          error: result.reason instanceof Error ? result.reason.message : String(result.reason)
        })
      }
    })
    return { attempted, succeeded, failed }
  }

  /** The transcript a native-resume provider's harness needs when the
   *  thread has history but no native id to resume: the driver forgot one
   *  its harness had no transcript for (recoverLostNativeSession), so the
   *  fresh process gets the thread's own dialogue as context, the way a
   *  provider switch seeds the new harness. A new thread has no assistant
   *  text yet and a live handle already holds the context: both get nothing. */
  private lostNativeHandoff(meta: SessionMeta): string {
    if (meta.nativeId !== null || !NATIVE_RESUME_PROVIDERS.has(meta.provider)) return ''
    if (this.handles.has(meta.id) || !this.store.hasAssistantText(meta.id)) return ''
    return handoffFromLog(this.store, meta.id)
  }

  /** The driver's harness had no transcript for the native id it was asked
   *  to resume (the thread's history moved here from another machine, or
   *  the CLI's store was purged); the id is forgotten. The failed turn
   *  is still settling (its result, then the stream's own error); once the
   *  status is at rest, boot fresh and continue — lostNativeHandoff replays
   *  the thread's transcript, so the last user message gets its answer. */
  /** `asked`: his stops and pauses of the thread when its harness asked (the gate at the send). A refusal consumes
   *  nothing: the native id is gone, so the thread's next boot carries the replay all the same. */
  private async recoverLostNativeSession(
    sessionId: string,
    asked: number,
    reason = "this host having no transcript for the thread's native session (its history moved here from another machine); the conversation so far is replayed above, so answer its last user message"
  ): Promise<void> {
    for (let i = 0; i < 40; i++) {
      if (this.closed) return
      const meta = this.store.getSession(sessionId)
      if (!meta) return
      if (!LIVE_STATUSES.has(meta.status)) break
      await new Promise<void>((resolve): void => void setTimeout(resolve, 250))
    }
    try {
      // The one admission, then the gate from the driver's ask.
      if (this.closed || this.restartRefusal(sessionId) !== null) return
      await this.continueErroredSession(
        sessionId,
        false,
        reason,
        undefined,
        false,
        undefined,
        false,
        asked
      )
    } catch (err) {
      console.error(
        `[sessions] lost native session: recovery failed for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  /** Answers whether the nudge went out. */
  private async continueErroredSession(
    sessionId: string,
    restartedDescendants: boolean,
    reason = 'a harness error (a session limit or similar) that the user has since fixed',
    run?: RunSettings,
    compactFirst = false,
    still?: (sessionId: string) => boolean,
    /** The caller holds the thread's place in the queue already. */
    holding = false,
    /** His stops and pauses of the thread when the continue was asked for; read now when the caller gives none. */
    asked = this.haltsOf(sessionId),
    /** The model the nudge goes on when not the row's (`continueRun`'s `model`). */
    model?: string
  ): Promise<boolean> {
    // A Stop or a Pause that lands after this continue was asked for ends it, whether it is booting or still waiting
    // its turn: nothing is sent against his word.
    // The tree's pause is read here too, so a door that skipped the admission sends nothing into a paused tree.
    const live = (id: string): boolean => this.haltsOf(sessionId) === asked && !this.isTreePaused(sessionId) && (still?.(id) ?? true)
    if (holding) return this.continueErroredOnce(sessionId, restartedDescendants, reason, run, compactFirst, live, model)
    // One continue of a thread at a time, whoever asks: the Continue button, a fleet press, the limits strip, the
    // host's own resume. A second one waits for the first, then goes only if the failure still shows: where the
    // first nudged the thread, a second nudge would be a second turn; where the first stood down (a host resume
    // his Continue took over), the second is the one that goes.
    return this.holdingNudge([sessionId], (waited) => {
      if (waited && !this.storedContinuableError(sessionId)) return Promise.resolve(false)
      return this.continueErroredOnce(sessionId, restartedDescendants, reason, run, compactFirst, live, model)
    })
  }

  /** How many times he has stopped or paused each thread (`interrupt`, `stopTree`, `pauseTree`): a continue reads
   *  it when it is asked for and again before it boots and before it nudges. */
  private readonly halts = new Map<string, number>()
  /** Words written into each thread by anyone but the app (his, a parent's), one count that only grows: a press's claim on
   *  the stop it answered holds only while no new turn has come in since. */
  private readonly words = new Map<string, number>()
  private wordsOf(sessionId: string): number {
    return this.words.get(sessionId) ?? 0
  }
  /** His Stops and Pauses of these threads so far, one count that only grows: a host move compares it across its transfer. */
  haltCount(ids: readonly string[]): number {
    return ids.reduce((n, id) => n + this.haltsOf(id), 0)
  }
  private haltsOf(sessionId: string): number {
    return this.halts.get(sessionId) ?? 0
  }
  /** His Pauses of each thread, counted apart (`halts` counts his Stops and his Pauses alike): a kickoff that stood
   *  down acts on the counter that moved, never on a reading of the tree. */
  private readonly pauses = new Map<string, number>()
  private pausesOf(sessionId: string): number {
    return this.pauses.get(sessionId) ?? 0
  }
  private noteHalt(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      this.halts.set(id, this.haltsOf(id) + 1)
      // Give an unsent pass back now. Its preparation may outlive the next
      // turn, whose settle must be free to take the pass exactly once.
      const active = this.passActive.get(id)
      if (active && !active.handed) {
        this.passActive.delete(id)
        this.passPending.set(id, active.pass)
      }
    }
  }

  /** The work each thread's continue is doing now: booting and nudging (`continueErroredSession`, `continueStops`). */
  private readonly nudging = new Map<string, Promise<void>>()

  /** Why the last host nudge on another model could not start its harness (R18-O5): said once, at the night's give-up,
   *  if this host has not restarted since. A send its harness refused is not one. */
  private readonly bootRefusals = new Map<string, string>()

  /** The model a harness spawned for `model` on this thread is recorded as (`spawnedWith`). */
  private spawnModelOf(meta: SessionMeta, model: string): string {
    const routed = resolveModel(meta.provider, model)
    return routed.provider === meta.provider ? routed.model : model
  }

  /** A nudge going on another model than the row's (Opus 5.6 for a Fable stop), from its boot until its send returns:
   *  his word meanwhile, naming no model, takes that model while the nudge's claim stands (`sendTurn`, M1). */
  private readonly lent = new Map<string, { model: string; still: () => boolean }>()

  /** Hold these threads' place in the continue queue while `run` works on them: whatever was ahead of them ends
   *  first (`waited` says something was), and no other continue of one starts until `run` is done. */
  private async holdingNudge<T>(ids: readonly string[], run: (waited: boolean) => Promise<T>): Promise<T> {
    const ahead = ids.flatMap((id) => this.nudging.get(id) ?? [])
    let release = (): void => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    for (const id of ids) this.nudging.set(id, held)
    // Each root's tree now has, then no longer has, a resume on its way (`treeHasLiveWork`): its row goes out again.
    this.pushRoots(ids)
    try {
      await Promise.all(ahead)
      return await run(ahead.length > 0)
    } finally {
      for (const id of ids) if (this.nudging.get(id) === held) this.nudging.delete(id)
      release()
      this.pushRoots(ids)
    }
  }

  /** Whether a continue of some thread of this root's tree is on its way (`nudging`). */
  private nudgingUnder(rootId: string): boolean {
    for (const id of this.nudging.keys()) if (this.rootSessionOf(id) === rootId) return true
    return false
  }

  private pushRoots(ids: readonly string[]): void {
    for (const rootId of new Set(ids.map((id) => this.rootSessionOf(id)))) {
      const root = this.store.getSession(rootId)
      if (root) this.notifyMeta(root)
    }
  }

  private async continueErroredOnce(
    sessionId: string,
    restartedDescendants: boolean,
    reason: string,
    run: RunSettings | undefined,
    compactFirst: boolean,
    still: ((sessionId: string) => boolean) | undefined,
    model?: string
  ): Promise<boolean> {
    if (this.closed || (still && !still(sessionId))) return false
    const meta = this.store.getSession(sessionId)
    if (
      !meta ||
      meta.status === 'running' ||
      meta.status === 'starting' ||
      meta.status === 'paused'
    ) {
      if (meta?.status === 'paused') throw new Error(`session ${sessionId} is manually paused`)
      return false
    }
    this.pendingReboot.delete(sessionId)
    this.kindReboot.delete(sessionId)
    // The failure this continue is for: one that lands while the nudge goes out is a new stop, and keeps its card, its hold and its row.
    const failed = this.failureGen.get(sessionId) ?? 0
    await this.dropHandle(sessionId, { replacing: true })
    if (this.closed || (still && !still(sessionId))) return false
    const switched = run ? await this.applyRunSettings(sessionId, meta, run) : { handoff: '' }
    if (this.closed) return false
    // Its job's home cannot be asked yet: the continue waits in line and goes by itself, unless he stopped it meanwhile.
    if (this.jobWait(sessionId)) {
      if (!model && (!still || still(sessionId))) {
        // A Continue taken: what a nudge that went in settles is settled now (below).
        this.permitAfterStop(sessionId)
        this.stopWatching.delete(sessionId)
        this.releaseCapHold(sessionId)
        this.erroredTurns.delete(sessionId)
        this.limited.delete(sessionId)
        this.queueResume(sessionId)
      }
      return false
    }
    const handoff = switched.handoff || this.lostNativeHandoff(this.store.getSession(sessionId) ?? meta)
    // A harness of another model up or booting already (he opened the thread): the nudge yields to it before it lends its
    // model to anyone.
    if (model && (this.handles.has(sessionId) || this.starting.has(sessionId)) && this.spawnedWith.get(sessionId)?.model !== this.spawnModelOf(meta, model)) return false
    // A nudge on another model lends it to his word while its claim stands (`lent`, M1).
    const lent = model ? { model, still: () => !this.closed && (!still || still(sessionId)) } : null
    if (lent) this.lent.set(sessionId, lent)
    try {
      void this.armBaseline(sessionId)
      const handle = await this.handleFor(sessionId, model ? { model } : undefined).catch((error: unknown) => {
        // Why the harness for a nudge on another model would not start, kept for the night's give-up (this host's life).
        if (model && !(error instanceof BootStopped)) this.bootRefusals.set(sessionId, error instanceof Error ? error.message : String(error))
        throw error
      })
      // This try's boot came up: an older try's refusal is no longer the last one's.
      this.bootRefusals.delete(sessionId)
      // Stopped while the harness booted: it stays up, idle, and nothing is sent.
      if (still && !still(sessionId)) return false
      // A harness another boot brought up meanwhile (he opened the thread) is not the nudge's model: nothing goes on it.
      if (model && this.spawnedWith.get(sessionId)?.model !== this.spawnModelOf(meta, model)) return false
      this.lastActivity.set(sessionId, Date.now())
      // The cut turn goes on as the turn it was.
      this.nextTurnBy.set(sessionId, this.turnStartedBy(sessionId))
      // The compaction runs as a turn of its own; the continue queues behind it.
      if (compactFirst && handle.compact) {
        await handle.compact()
        // Stopped while it compacted: the harness stays up, idle, and nothing is sent.
        if (still && !still(sessionId)) return false
      }
      // What parked while the thread was stopped rides in the same send: it wakes once, with all of it.
      const parked = this.takeReports(sessionId)
      try {
        const provider = (this.store.getSession(sessionId) ?? meta).provider
        const nudge = `${handoff ? `${handoff}\n\n` : ''}${continueWords(reason, { children: restartedDescendants, provider })}${parked.text ? `\n\n${parked.text}` : ''}`
        // The last word is the driver's, right before the text enters the harness (`SendOpts.still`). The turn this
        // nudge opens is watched for itself: a silence retries the nudge, never an earlier message.
        const retry: SilenceRetry = { kind: 'host', text: nudge, retried: false }
        await handle.send(nudge, undefined, { still: () => !this.closed && (!still || still(sessionId)), retry })
      } catch (error) {
        this.parkReports(sessionId, parked.items)
        throw error
      }
      // He stopped it while the nudge went out, read before the row moves: the failure keeps showing below.
      const stopped = !!still && !still(sessionId)
      // A Continue's nudge is in: a turn he permits (his Continue, Continue all, the strip's Resume all and Resume as
      // Opus), so a Stop of his before it stands no more. The host's own resumes never get here for a thread he stopped:
      // their checks refuse it first (R5-O1).
      // A master he stopped watching may watch again after it, as after his message (sendTurn).
      if (!stopped) {
        this.permitAfterStop(sessionId)
        this.stopWatching.delete(sessionId)
      }
      this.bootRefusals.delete(sessionId)
      // The nudge is in: a nudge on another model moves the row in this same step, before anyone is told it went.
      if (model) {
        this.recordFall(sessionId, model)
        const next = this.store.updateSession(sessionId, { model })
        if (next) this.notifyMeta(next)
      }
      this.sentReports(sessionId, parked.items)
      // The replacement accepted the work. Only now settle the old chips;
      if (this.closed || (this.failureGen.get(sessionId) ?? 0) !== failed) return true
      // He stopped it while the nudge went out: the failure keeps showing, so its row stays his and what is parked keeps waiting.
      if (stopped) return true
      // a boot or send failure leaves the fold true for another retry.
      if (this.storedContinuableError(sessionId)) this.append(sessionId, { type: 'errors-cleared' })
      this.releaseCapHold(sessionId)
      this.erroredTurns.delete(sessionId)
      this.limited.delete(sessionId)
      return true
    } catch (error) {
      // A newer failure owns its own switch and status.
      const same = (this.failureGen.get(sessionId) ?? 0) === failed
      if (same) this.limited.delete(sessionId)
      if (this.closed) return false
      // Stopped while the replacement booted, or while the driver prepared the nudge: nothing went, its rows are written.
      if (error instanceof BootStopped || error instanceof SendStoodDown) return false
      // A refusal after his newer Stop, Pause or word is no longer this attempt's to write.
      if (error instanceof SendRefused && still && !still(sessionId)) return false
      // A nudge on another model that never went in leaves the row as it was, its stop showing: no error of its own.
      const current = this.store.getSession(sessionId)
      if (!model && same && current && current.status !== 'paused') {
        if (error instanceof SendRefused) this.refusedOnRow(sessionId, error, 'error')
        else this.append(sessionId, { type: 'status', status: 'error' })
      }
      throw error
    } finally {
      if (lent && this.lent.get(sessionId) === lent) this.lent.delete(sessionId)
    }
  }

  /** Dispose a session's harness. `orphan` says no replacement will boot:
   *  the row is shelved, so an open status is settled idle here. Without
   *  it only a watching row settles — a mid-turn drop (harness gone, a
   *  reboot) hands the live turn to a fresh handle with no status write,
   *  and marking it idle would show a running turn as finished. */
  private async dropHandle(sessionId: string, opts: { orphan?: boolean; replacing?: boolean } = {}): Promise<void> {
    const inflight = this.starting.get(sessionId)
    if (inflight) await inflight.catch(() => {})
    this.denyPendingApprovals(sessionId)
    this.answeredInMessage.delete(sessionId)
    // A steer the harness being put down held unread dies with its process: it goes again, or is said not delivered.
    this.steersLost(sessionId)
    // So does a plan_complete its turn called: no later settle runs it.
    takeCompletion(sessionId)
    // One on its way to a replacement is that harness's own message.
    this.steersSettled(sessionId)
    this.bumpSteerEra(sessionId)
    const handle = this.handles.get(sessionId)
    this.handles.delete(sessionId)
    this.starting.delete(sessionId)
    // The process takes its calls with it: nothing of them is left to move for a steer.
    this.callsInFlight.forget(sessionId)
    this.openCalls.forget(sessionId)
    this.runsInFlight.forget(sessionId)
    this.waitEnds.forget(sessionId)
    this.callTasks.delete(sessionId)
    this.disarmSteerMove(sessionId)
    this.pinMoved.delete(sessionId)
    if (handle) await handle.dispose().catch(() => {})
    if (handle || inflight) this.scheduler.schedule()
    // The process took its background tasks with it: a watching row has
    // nothing left to wait on (the disposed handle stays mute, so this is
    // the only idle it will get).
    // An archived row gets the same: interrupt() only asked the handle to
    // stop and left the closing idle to its stream, which the disposed
    // handle never relays — the row would stay running with no process.
    this.watching.delete(sessionId)
    if (this.closed) return
    // `replacing`: a turn starts on a fresh handle right after, and an idle
    // here would wake the settle's drains under it.
    const status = this.store.getSession(sessionId)?.status
    if (opts.replacing) return
    if (status === 'watching' || (opts.orphan && status && LIVE_STATUSES.has(status))) {
      this.append(sessionId, { type: 'status', status: 'idle' })
    }
  }

  /** Whether a live handle no longer matches its thread: the model or
   *  effort it was spawned with, the pin that applies, or a reboot owed
   *  since (a tune or an account move while the thread was live). A live
   *  CLI took `--model` and its account scope at spawn only. */
  /** `model`: the model this turn goes on when the row does not say it yet (his word taking a nudge's model). */
  private staleHandle(sessionId: string, model?: string): boolean {
    if (!this.handles.has(sessionId)) return false
    if (this.pendingReboot.has(sessionId) || this.kindReboot.has(sessionId)) return true
    if (this.pinMoved.has(sessionId) && !this.watching.get(sessionId)?.length) return true
    const owed = this.handles.get(sessionId)?.needsReboot?.()
    if (owed) {
      console.log(`[sessions] ${sessionId}: a fresh harness for this turn (${owed})`)
      return true
    }
    const meta = this.store.getSession(sessionId)
    const spawned = this.spawnedWith.get(sessionId)
    if (!meta || !spawned) return false
    const routed = resolveModel(meta.provider, model ?? meta.model)
    const wanted = routed.provider === meta.provider ? routed.model : (model ?? meta.model)
    // A harness that takes the effort with each turn (`liveTune`) is never stale for it.
    const liveTune = BUILT_IN_DRIVERS[meta.provider]?.liveTune === true
    return (
      spawned.model !== (wanted ?? null) ||
      (!liveTune && spawned.reasoning !== (meta.reasoning ?? null)) ||
      spawned.pin !== (this.pinOf(meta)?.name ?? null)
    )
  }

  /** Put a live handle down at its next turn start, never mid-turn: what it
   *  was spawned with no longer holds (the bridge's TEMP_CODE_ADDONS, fixed
   *  at spawn, after its scope gained its first add-on or lost its last). The
   *  thread resumes on its transcript. Answers whether a handle was marked. */
  rebootAtNextTurn(sessionId: string): boolean {
    if (!this.handles.has(sessionId)) return false
    this.pendingReboot.add(sessionId)
    return true
  }

  /** A server opened to a thread since its harness started (servers/tools.ts): the turn that starts goes on a harness
   *  that lists the tools, and the thread is told; while its own work would end with the old one, only told. */
  private hearServers(sessionId: string, busy: boolean): void {
    const meta = this.store.getSession(sessionId)
    const came = meta && serversCameTo(meta, busy)
    if (!came) return
    if (came.restart) this.rebootAtNextTurn(sessionId)
    // A harness that starts now reads the line in its own prompt, or with the thread's first message.
    const reads = came.restart && (meta.provider === 'antigravity' || !this.store.hasUserText(sessionId))
    if (!reads) this.holdNotice(sessionId, came.line)
  }

  /** At a turn start with no turn open: put a stale handle down so the next
   *  handleFor() resumes on the thread's settings. Its background tasks go
   *  with it; the status is left to the turn starting. */
  private async rebootIfStale(sessionId: string, model?: string): Promise<void> {
    if (this.closed) return
    this.hearServers(sessionId, !!this.watching.get(sessionId)?.length)
    // Its job could not be confirmed when it started: asked for again, so the turn has the job's tools if it can now.
    if (this.lateJobHere && this.lateJobOf(sessionId) && this.store.hasUserText(sessionId)) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([this.lateJobHere(sessionId), new Promise<void>((resolve) => (timer = setTimeout(resolve, ONE_KIND_ASK_MS)))])
      clearTimeout(timer)
      if (this.closed) return
    }
    // A thread whose job lives on another computer: his switches for its servers may have changed there since its CLI
    // started, and only the job's home restarts its own threads at his press (openServers.ts `ownServersStale`). Asked
    // here, so every way a turn starts asks it: his message, a report, a turn pass, a resume.
    const live = this.store.getSession(sessionId)
    const asksHome = !!live && fencedSession(live) && (live.provider === 'claude' || live.provider === 'codex' || live.provider === 'muse' || live.provider === 'antigravity')
    // Or a server of his had no tools when the program started, for want of a sign-in Docket may have now.
    const unsigned = startedUnsigned(sessionId)
    if (live && (asksHome || unsigned) && this.handles.has(sessionId) && !this.pendingReboot.has(sessionId)) {
      const open = (): boolean => {
        const at = this.store.getSession(sessionId)?.status
        return at === 'running' || at === 'starting' || at === 'waiting'
      }
      const was = open()
      // Muse Code's and Antigravity's lists are asked as Claude Code's: their hold, like its, is judged at each call.
      if ((asksHome && (await ownServersStale(live.provider === 'codex' ? 'codex' : 'claude', live))) || (unsigned && (await signInCame(sessionId)))) this.rebootAtNextTurn(sessionId)
      if (this.closed) return
      // The ask may have waited on the home: a turn that opened meanwhile keeps its CLI, and the mark stands for the next.
      if (!was && open()) return
    }
    if (!this.staleHandle(sessionId, model)) return
    this.pendingReboot.delete(sessionId)
    this.kindReboot.delete(sessionId)
    this.pinMoved.delete(sessionId)
    await this.dropHandle(sessionId, { replacing: true })
  }

  /** A harness spawned into a missing cwd dies with the SDK's misleading
   *  "binary failed to launch (libc)" error. Catch it here instead — and
   *  for app-managed project worktrees, quietly remake the checkout: same
   *  slug → same path, and the branch is re-created from the repo HEAD
   *  when it was deleted along with the directory. */
  private async ensureCwd(meta: SessionMeta): Promise<void> {
    // Asked without holding the loop: a hung mount stalls this start alone (R2-S5).
    if (await stat(meta.cwd).then(() => true, () => false)) return
    const project = meta.projectId ? this.store.getProject(meta.projectId) : null
    if (project && project.mode === 'worktree' && project.cwd === meta.cwd) {
      const ws = this.store.listWorkspaces().find((w) => w.id === project.workspaceId)
      if (ws) {
        const restored = await addProjectWorktree(ws.path, project.name, {
          branch: project.branch ?? undefined
        })
        void sharePackages(ws.path, restored.cwd)
        if (restored.cwd === meta.cwd) return
        throw new Error(
          `this project's checkout was missing; its branch is now checked out at ${restored.cwd}, not ${meta.cwd} — repoint the project or remove that checkout`
        )
      }
    }
    const own = this.store.getSetting(OWN_WORKTREE + meta.id)
    const repo = own && this.store.listWorkspaces().find((w) => w.id === (project?.workspaceId ?? meta.workspaceId))
    if (own && repo) {
      const again = await this.ownWorktree(repo, JSON.parse(own) as { name: string; branch: string })
      if (again.cwd === meta.cwd) return
      throw new Error(`this thread's folder is gone, and its branch ${again.branch} is checked out at ${again.cwd}`)
    }
    throw new Error(`this thread's folder no longer exists: ${meta.cwd}`)
  }

  /** A checkout for one thread, on a branch it opens or makes: git's worktree alone, never a project. */
  private async ownWorktree(repo: WorkspaceMeta, ask: { name: string; branch?: string; baseRef?: string }): Promise<{ cwd: string; branch: string }> {
    if (!repo.git) throw new Error(`${NO_WORKTREE}: worktree projects need a git workspace`)
    try {
      const made = await addProjectWorktree(repo.path, ask.name, { ...(ask.branch ? { branch: ask.branch } : {}), ...(ask.baseRef ? { baseRef: ask.baseRef } : {}) })
      void sharePackages(repo.path, made.cwd)
      return made
    } catch (err) {
      throw new Error(`${NO_WORKTREE}: ${(err as { stderr?: string }).stderr?.trim() || (err instanceof Error ? err.message : String(err))}`)
    }
  }

  /** A thread whose tree's root is marked and works in a checkout his code threads share (a workspace's or a project's
   *  own): one an older version made before every marked root had its own worktree (d3b4da747). */
  private legacySharedMarked(sessionId: string): boolean {
    // Judged on the tree's root: its subagents work where it does (R3-O2).
    const meta = this.store.getSession(this.rootSessionOf(sessionId))
    if (!meta || !marked(meta) || this.store.getSetting(IN_PLAIN_FOLDER + meta.id) !== null) return false
    return this.store.listWorkspaces().some((w) => w.path === meta.cwd) || this.store.listProjects().some((p) => p.cwd === meta.cwd)
  }

  /** The folder a job's thread works in with no checkout between (plainFolder.ts), a helper's its root's; null for any other thread. */
  plainFolderOf(sessionId: string): string | null {
    const root = this.rootSessionOf(sessionId)
    return this.store.getSetting(IN_PLAIN_FOLDER + root) === null ? null : (this.store.getSession(root)?.cwd ?? null)
  }
  /** What a tool that needs a branch answers with there: the folder and its repos; null in a repo. */
  repoFolderAt(path: string): Promise<RepoFolder | null> {
    return repoFolder(path, this.scopeFacts())
  }
  /** His instruction and settings files there as a thread's turn found them. */
  private readonly configSeen = new Map<string, Map<string, string>>()

  /**
   * A shell, and a program that asks nobody before it edits, can still write one of his instruction files in such a
   * folder. That is seen as the turn ends and said on the thread he reads (a helper's on its root), never put back: it
   * may have been him. A turn that ends watching is looked at again when its work is over.
   */
  private watchConfig(sessionId: string, status: SessionMeta['status']): void {
    const working = status === 'starting' || status === 'running' || status === 'waiting'
    const before = this.configSeen.get(sessionId)
    if (working === !!before && status !== 'watching') return
    const folder = this.plainFolderOf(sessionId)
    if (!folder) return
    const now = configState(folder)
    if (working || status === 'watching') this.configSeen.set(sessionId, now)
    else this.configSeen.delete(sessionId)
    const changed = before && !working ? configChanged(before, now) : []
    const root = this.rootSessionOf(sessionId)
    // A root still in its own turn says it at that turn's end.
    if (changed.length && (root === sessionId || !this.configSeen.has(root))) this.append(root, { type: 'notice', kind: 'harness', message: configChangedWords(folder, changed) })
  }

  /** What some pillar denies this thread's harness (a mail chat's narrowing), as one key; set by Work (work/threads.ts). */
  narrowingOf: ((sessionId: string) => readonly string[]) | null = null
  private narrowedKey(sessionId: string): string {
    return [...(this.narrowingOf?.(sessionId) ?? [])].sort().join(',')
  }
  /** A live or starting harness spawned under another narrowing than the thread now has: a fresh mail chat marked after its create booted one. */
  private narrowingMoved(sessionId: string): boolean {
    const spawned = this.spawnedWith.get(sessionId)
    return !!spawned && spawned.narrowed !== this.narrowedKey(sessionId)
  }

  /** Why a thread may not run at all (a mail chat whose Mail did not load); set by Work (work/threads.ts). */
  turnRefusalOf: ((sessionId: string) => string | null) | null = null
  /** A root thread made here for a master on another host, before its first send (`create`): index.ts hands it to that
   *  master's host (crossHostThreads `joinFarMaster`), with the threads that may have started it. */
  joinFarMaster: ((thread: SessionMeta, starters: string[]) => void) | null = null

  /** `override`: a model for this boot alone (a nudge going on as Opus 5.6): the harness spawns on it while the row keeps
   *  its own, and a boot that fails writes nothing to the row. */
  private async handleFor(sessionId: string, override?: { model: string }): Promise<DriverHandle> {
    if (this.closed) throw new BootStopped()
    const refused = this.turnRefusalOf?.(sessionId)
    if (refused) throw new Error(refused)
    // An old marked thread in a folder his code threads share takes no further turn there, whatever opens it: his send,
    // the host's resume at boot or after a limit, a Resume, a report drain, a subagent of it. Never moved (R2-S4, R3-O2).
    if (this.legacySharedMarked(sessionId)) {
      // A host-made attempt (a boot resume, a report drain, a limit's resume) has no one to answer: the reason goes on
      // the thread once, where he reads it (R4-S6). His own send was refused in its words before it got here.
      const said = this.store.lastEvents(sessionId, 10).some((r) => r.event.type === 'error' && r.event.message === LEGACY_SHARED_MARKED)
      if (!said) this.append(sessionId, { type: 'error', message: LEGACY_SHARED_MARKED })
      throw new WorkRefused(LEGACY_SHARED_MARKED)
    }
    // A harness the watchdog put down is still closing: the next one starts once it has.
    const retiring = this.retiring.get(sessionId)
    if (retiring) await retiring.catch(() => {})
    // A harness spawned before the thread was narrowed never takes its turn, whatever the order of the marks and the send.
    if ((this.handles.has(sessionId) || this.starting.has(sessionId)) && this.narrowingMoved(sessionId)) {
      console.log(`[sessions] ${sessionId}: a fresh harness under the thread's narrowing`)
      await this.dropHandle(sessionId, { replacing: true })
    }
    const existing = this.handles.get(sessionId)
    if (existing) return existing
    // A thread an update's drain parked gets a harness again (his message, the release, the boot): the sweep reads it as any other.
    if (this.updateParked.has(sessionId) && !this.starting.has(sessionId)) this.resumePending.delete(sessionId)
    const inflight = this.starting.get(sessionId)
    if (inflight) {
      // A boot started for another model than this turn's (a nudge's Opus 5.6 whose loan has ended): put down, and this
      // turn boots its own.
      const row = this.store.getSession(sessionId)
      const want = override?.model ?? row?.model ?? null
      // A host nudge never puts down a boot a turn may wait on: it joins it, and stands down if its model is not its own.
      if (!override && row && this.spawnModelOf(row, want ?? '') !== (this.spawnedWith.get(sessionId)?.model ?? null)) {
        await this.dropHandle(sessionId, { replacing: true })
        return this.handleFor(sessionId, override)
      }
      // A start already under way may have read the thread before it was narrowed: judged once it lands.
      const handle = await inflight
      if (!this.narrowingMoved(sessionId)) return handle
      return this.handleFor(sessionId)
    }

    const stored = this.store.getSession(sessionId)
    if (!stored) throw new Error(`unknown session: ${sessionId}`)
    this.assertNotMoving(sessionId)
    // A sister boots only on a harness the host can keep from its shell, and only once her read tools are served.
    if (this.store.sisterOf(sessionId)) {
      const notHere = sisterProviderRefusal(stored.provider)
      if (notHere) throw new Error(notHere)
      if (!this.sisterReady?.()) throw new Error('The sister cannot start on this computer: her read tools are not served here.')
    }
    // Every respawn (continue, account refresh, resume) reads the row, so a
    // row holding a display slug (`fable-5.1`) must be normalized here too,
    // not only at send time: the driver launches `--model` from this.
    const routed = resolveModel(stored.provider, override?.model ?? stored.model)
    const meta = routed.provider === stored.provider ? { ...stored, model: routed.model } : { ...stored, model: override?.model ?? stored.model }
    // The last check before a process exists: a Work row on a harness with no fence boots nothing, however it came to be there.
    const unfenced = fencedSession(meta) ? workProviderRefusal(meta.provider) : null
    if (unfenced) throw new WorkRefused(unfenced)
    const driver = BUILT_IN_DRIVERS[meta.provider]
    // The account this process spends from: the pin that applies (its
    // project's, its workspace's), else the best account for its model by
    // the live load right now. A spawn drops the plain preference for the
    // sticky account, the same rule refreshAccount applies to idle threads,
    // so a burst of resumes spreads instead of stacking on the last
    // snapshot's favourite; a thread whose large context is still cached
    // there stays (accountScore.ts `holdsCache`). The row shows the pick at once; the
    // gateway corrects it.
    const pin = this.pinOf(meta)
    // A host resume's boot leaves out the accounts an earlier try of the stop could not start on (`resumeAvoid`).
    const avoid = this.resumeAvoid.get(sessionId)
    const { route, current, vanished } = this.limits?.routeFor(meta, pin, { fresh: true, ...(avoid?.length ? { avoid } : {}) }) ?? { route: null, current: null }
    if (vanished) this.accountGone(meta, pin, vanished)
    this.spawnedWith.set(sessionId, { model: meta.model ?? null, reasoning: meta.reasoning ?? null, pin: vanished?.pin ? null : (pin?.name ?? null), narrowed: this.narrowedKey(sessionId) })
    // What this harness takes of a job at its spawn: its tool list and, on Claude and Codex, the rule in its prompt.
    this.plainTold.set(sessionId, this.plainNameOf(meta))
    this.setAccount(sessionId, current)
    // A Meta model with no Meta key on this host never goes out unscoped to
    // Anthropic or OpenAI: the send fails here with the host's one line
    // (failureKind.ts reads it as account_unknown with Add key…).
    const noKey = this.limits !== null && route === null && routedProviderOf(meta.provider, meta.model) === 'meta'

    // A code harness in a checkout the boot is still clearing of old Work copies waits for that checkout alone (R1-S1).
    const project = fencedSession(meta) ? null : meta.projectId ? this.store.getProject(meta.projectId) : null
    const cleared = (): Promise<void> =>
      fencedSession(meta)
        ? Promise.resolve()
        : fencedClearOf([meta.cwd, project?.cwd]).then((refused) => {
            if (refused) throw new Error(refused)
          })
    const startP = (noKey ? Promise.reject(new Error(NO_META_KEY_MESSAGE)) : cleared().then(() => this.ensureCwd(meta)))
      // While the app's installer runs, the launch waits for it (drivers/installGate.ts).
      .then(() => launchGate(meta.provider))
      .then(async () => {
        if (this.closed) throw new BootStopped()
        // The app's version this launch boots, for "threads still on" (Settings → Agent apps); never waited on.
        void launchVersion(meta.provider).then((version) => {
          if (version && !this.closed) this.store.setSessionAppVersion(sessionId, version)
        })
        // claude reads the away state into its system prompt at this spawn
        // (mechanicsFor), agy where its append carries the away mechanics
        // (systemPromptMechanics); every other harness reads it in its first
        // message, or not at all on a resume, so its next turn catches up.
        if (meta.provider === 'claude' || (meta.provider === 'antigravity' && systemPromptMechanics(meta)?.includes(AWAY_MECHANICS)))
          this.awayToldAs.set(sessionId, this.awayDelivery(sessionId))
        else this.awayToldAs.delete(sessionId)
        const start = () => driver.start({
          // Drivers seed goal state from here (resume dedup, watcher init).
          session: { ...meta, goal: this.goalOf(sessionId) },
          route,
          meta: () => this.store.getSession(sessionId) ?? null,
          // The gateway re-points the row's account at each request; until then it is the spawn's.
          accountOf: () => this.store.getSession(sessionId)?.account ?? current,
          emit: (event) => {
            if (this.closed) return
            // A harness an update's drain put down says nothing more of its turn: the row waits as it stood.
            if (this.updateParked.has(sessionId) && !this.handles.has(sessionId) && !this.starting.has(sessionId)) return
            // A kickoff in flight owns its outcome: the driver's idle waits for it (`startQueued`).
            const kicking = event.type === 'status' && event.status === 'idle' ? this.kicking.get(sessionId) : undefined
            if (kicking) {
              kicking.idle = true
              return
            }
            if (event.type === 'steer') this.stampSteer(sessionId, event.steerId, event.state, { how: event.how, reason: event.reason })
            else if (!this.interceptAway(sessionId, event)) this.append(sessionId, this.markedAnswer(sessionId, event))
          },
          requestApproval: (req) => this.requestApproval(sessionId, req),
          awaitBaseline: () => this.awaitBaseline(sessionId),
          beforeWrite: (path) => this.checkpoints?.beforeWrite?.(sessionId, path) ?? Promise.resolve(),
          observeUsage: (windows) => {
            if (this.closed) return
            const account = this.store.getSession(sessionId)?.account ?? current
            if (account && isAccountProvider(meta.provider)) this.limits?.observeUsage?.(meta.provider, account, windows)
          },
          observeLimit: (window, resetsAt) => {
            if (this.closed) return
            const stored = this.store.getSession(sessionId)?.account ?? current
            // An Antigravity thread is routed to no account yet: it spends the first profile's, as its driver picks.
            const account = meta.provider === 'antigravity' ? agyRowOf(stored) : stored
            if (account && isAccountProvider(meta.provider)) this.limits?.observeQuota?.(meta.provider, account, window, resetsAt)
          },
          mark: (phase, note) => {
            if (this.closed) return
            // A boot ahead of any send (an eager create) has no span yet: its word waits for the first send.
            if (phase === 'handle' && note) this.bootedAs.set(sessionId, note)
            this.spans.mark(sessionId, phase, note)
            if (phase === 'first-content') this.steerFallback(sessionId)
          },
          mcpTiming: (timing) => this.spans.mcp(sessionId, timing),
          observeRun: (signal) => this.observeRun(sessionId, signal),
          toolResultTail: (callId, output) => this.toolResultTail?.(sessionId, callId, output) ?? Promise.resolve(null),
          returnWhispers: (texts) => {
            if (this.closed) return
            for (const text of texts) this.holdNotice(sessionId, text)
          },
          setNativeId: (nativeId) => {
            if (this.closed) return
            const next = this.store.updateSession(sessionId, { nativeId })
            if (next) this.notifyMeta(next)
          },
          nativeSessionLost: (reason) => {
            if (this.closed) return
            const next = this.store.updateSession(sessionId, { nativeId: null })
            if (next) this.notifyMeta(next)
            void this.recoverLostNativeSession(sessionId, this.haltsOf(sessionId), reason)
          },
          harnessGone: () => {
            if (this.closed) return
            this.settleGoneHarness(sessionId)
          }
        })
        // A stamped project thread whose repo files were never read takes them at this spawn (the backfill's threads).
        // On a stand-in only after the job's home answered its settings: his off there is heard first (`oneKindHeard`).
        const kindText = async (): Promise<void> => {
          await this.kindTextDue(meta).catch(() => {})
          if (this.closed) throw new BootStopped()
        }
        // A code thread a job's thread started reads its job's server settings at its start too (openServers.ts). A job
        // that lives elsewhere is asked for them, and for whether the repo is still linked, before the driver starts.
        const marked = meta.scope !== 'work' && !projectThread(meta) ? (this.markedJob?.(meta) ?? null) : null
        if (marked?.home && this.withMarkedJob) {
          return this.withMarkedJob(meta, marked, async () => {
            await kindText()
            return start()
          })
        }
        const job = meta.scope === 'work' ? workHomeOfSession(this.scopeFacts(), meta)
          : projectThread(meta) ? await this.projectSites?.confirm(meta) : null
        // His own thread in a repo has its work to do whether or not the job's home answers: it waits for that home
        // `ONE_KIND_ASK_MS` at most, and for no list of repos (repo_open is offered to it by this computer's links).
        const plain = !job && this.plainJobHere && !fencedSession(meta) ? await this.plainJobsAtSpawn(meta) : []
        const { withJobSettings } = this
        if (plain.length && withJobSettings) {
          // Each job's settings from its own home, one inside the other: an answer is read by its job's id alone.
          const under = async (left: readonly WorkspaceMeta[]): Promise<DriverHandle> => {
            if (left.length) return withJobSettings(left[0]!, () => under(left.slice(1)), ONE_KIND_ASK_MS)
            this.kindReboot.delete(sessionId)
            if (this.closed) throw new BootStopped()
            return start()
          }
          return under(plain)
        }
        if (!job || typeof job === 'string' || !job.home || !this.withJobSettings) {
          await kindText()
          return start()
        }
        return this.withJobSettings(job, async () => {
          await kindText()
          // The home's answer just above may have moved the switch and marked this very thread: this spawn is the
          // fresh one, so it owes itself no second for the kind. A reboot owed for any other reason (a tune or his
          // rules saved while this boot ran) is not the kind's to clear: it stands.
          this.kindReboot.delete(sessionId)
          if (meta.agentType !== 'reviewer') await this.prepareRepoTools?.(sessionId)
          if (this.closed) throw new BootStopped()
          return start()
        })
      })
      .then(async (handle) => {
        this.starting.delete(sessionId)
        if (this.closed) {
          await handle.dispose().catch(() => {})
          throw new BootStopped()
        }
        // The person hit Stop while this booted: put it down unsent, write
        // the stop the interrupt would have produced, and tell every
        // caller that waited on the boot to send nothing.
        if (this.stopBooting.delete(sessionId)) {
          await handle.dispose().catch(() => {})
          if (this.closed) throw new BootStopped()
          this.scheduler.schedule()
          const status = this.store.getSession(sessionId)?.status
          if (status && LIVE_STATUSES.has(status)) {
            this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
            this.append(sessionId, { type: 'status', status: 'idle' })
          }
          throw new BootStopped()
        }
        this.handles.set(sessionId, handle)
        this.parked.delete(sessionId)
        // A fresh harness: its first context reading is its own fixed overhead.
        this.firstContexts.delete(sessionId)
        // A thread that went idle while its harness booted can now give its
        // slot to the queue (reclaimIdle only puts down a booted harness).
        if (this.indexOf().byId.get(sessionId)?.status === 'idle') this.scheduler.schedule()
        return handle
      })
      .catch((err) => {
        this.starting.delete(sessionId)
        // A boot his Stop reached ends stopped, whatever it returns: one that rejects with his Stop pending settles as
        // that Stop before any error is written, so no cut is registered and no recovery is owed (first boot and
        // replacement alike); every caller hears BootStopped and leaves through its own stand-down.
        if (this.stopBooting.delete(sessionId) && !this.closed && !(err instanceof BootStopped)) {
          this.scheduler.schedule()
          const status = this.store.getSession(sessionId)?.status
          if (status && LIVE_STATUSES.has(status)) {
            this.append(sessionId, { type: 'error', message: 'turn ended: interrupted', stopped: true })
            this.append(sessionId, { type: 'status', status: 'idle' })
          }
          throw new BootStopped()
        }
        // A failed boot for a nudge alone leaves the row as it was; one his word waits on (`lent`, the row starting for
        // it) says why, as any boot does.
        // So does a resume or a look its job's home cannot answer yet (`quietBoots`).
        if (this.closed || err instanceof BootStopped || (err instanceof JobNotReady && this.quietBoots.has(sessionId)) || (override && this.row(sessionId)?.model !== override.model)) throw err
        this.append(sessionId, {
          type: 'error',
          message: err instanceof Error ? err.message : String(err)
        })
        this.append(sessionId, { type: 'status', status: 'error' })
        throw err
      })
    this.starting.set(sessionId, startP)
    return startP
  }

  append(sessionId: string, event: AgentEvent): void {
    if (this.closed) return
    // Every new user row says whether it is a forward: a reader takes the shape for one only on a row from before the
    // mark, never on text of his shaped like one (fold.ts, the phone's TranscriptRows, forward.ts sentOn).
    if (event.type === 'user-text' && event.forward === undefined) event = { ...event, forward: false }
    // Streaming previews (partial tool input) are broadcast-only: each one
    // carries the whole input so far, so persisting them would write the
    // same growing payload into the log over and over. The final tool-call
    // event has everything replay needs. A streamed Write sends many a
    // second: they leave before any lookup.
    if (event.type === 'tool-call' && event.partial) {
      const row: EventRow = { sessionId, seq: -1, ts: Date.now(), event, ephemeral: true }
      for (const listener of this.subscribers.get(sessionId) ?? []) listener(row)
      return
    }
    // A manual pause wins races with the old provider and with a replacement
    // handle that has not accepted its continuation yet. Pause never gains
    // an error chip or loses its state through a late status callback.
    // Every row read on this path is the index's (sessionIndex.ts), never a SELECT.
    const persisted = this.row(sessionId)
    if (persisted?.status === 'paused' && (event.type === 'status' || event.type === 'error')) {
      return
    }
    // A master whose batch is open never idles (CLAUDE.md "Master threads"):
    // its harness stays up as `watching` and the batch's settles and reports
    // wake it; batch.ts open() says when the batch is done and the next idle
    // is a real one. Below, such a watching counts as idle for the queue,
    // the completed-turn pass and the boot ledger.
    // A second silence on one message (the first-output watchdog): the idle
    // the driver settles with is an error, with the row that says why.
    if (event.type === 'status' && event.status === 'idle' && this.silenceFailed.delete(sessionId)) {
      this.append(sessionId, { type: 'error', message: FIRST_OUTPUT_GAVE_UP })
      event = { type: 'status', status: 'error' }
    }
    // The thrash guard ended this turn: the driver's own row for the cut
    // turn is dropped, and its settle writes the guard's row and fails.
    if (event.type === 'error' && this.thrashing.has(sessionId)) return
    if (event.type === 'status' && (event.status === 'idle' || event.status === 'error') && this.thrashing.has(sessionId)) {
      const row = this.thrashing.get(sessionId)!
      this.thrashing.delete(sessionId)
      this.append(sessionId, { type: 'error', message: row })
      event = { type: 'status', status: 'error' }
    }
    // His Stop is read here, where the settle is chosen: a stopped master idles, and what is parked waits for its next
    // permitted send (a watching settle would drain it into a turn of its own); his Stop's mark on disk too, so a
    // restart before the settle idles it the same way (R4-S2).
    const masterWatch = event.type === 'status' && event.status === 'idle' && !this.stopping.has(sessionId) && this.masterKeepsWatching(sessionId) && !this.stopMarked(sessionId)
    if (masterWatch) event = { type: 'status', status: 'watching' }
    // Research boards: web tool calls anywhere in a research thread's agent
    // tree surface as research-source events on the ROOT session (partials
    // returned above, so every tool-call here is final).
    if (event.type === 'tool-call') this.harvestResearchCall(sessionId, event)
    else if (event.type === 'tool-result') this.harvestResearchTitle(sessionId, event)
    // A turn's phase before its first content is activity, never a row:
    // folded onto the meta and pushed, then dropped.
    if (event.type === 'phase') {
      const slept = this.asleep(sessionId)
      if (event.phase === null) this.phases.delete(sessionId)
      else this.phases.set(sessionId, { ...event, at: Date.now() })
      // The sleep is over: the lines held for it go now (`wake`).
      if (slept && event.phase !== 'sleeping') this.wake(sessionId)
      const meta = this.row(sessionId)
      // On a row not yet in a turn (the eager boot's cold spawn) the phase
      // is kept for the send and shows nothing now.
      if (event.phase !== null && !(meta && PHASE_STATUSES.has(meta.status))) return
      // A phase cleared mid-compaction is back to compacting, not thinking.
      const act = event.phase === null && this.compacting.has(sessionId) ? COMPACTING_ACTIVITY : activityOf(event, !!meta && sessionScopeOf(meta) === 'work')
      if (act === null) this.activities.delete(sessionId)
      else if (act) this.activities.set(sessionId, act)
      if (meta) this.notifyMeta(meta)
      return
    }
    // Live context accounting is meta, not transcript: fold it onto the
    // session row and push, never into the log.
    if (event.type === 'context') {
      const prev = this.liveContexts.get(sessionId)
      const window = event.window ?? prev?.window ?? null
      if (prev?.tokens === event.tokens && prev?.window === window) return
      const context = { tokens: event.tokens, window }
      if (!this.firstContexts.has(sessionId)) this.firstContexts.set(sessionId, context)
      this.liveContexts.set(sessionId, context)
      const meta = this.row(sessionId)
      this.store.setSessionContext(sessionId, context, { at: Date.now(), model: this.spawnedWith.get(sessionId)?.model ?? meta?.model ?? null, account: meta?.account ?? null })
      if (meta) this.notifyMeta(meta)
      this.checkNotesReminder(sessionId, event.tokens, window)
      return
    }
    // The window was squeezed: the next thing this harness reads is the
    // thread's own notes (threadNotes.ts), ahead of whatever comes next —
    // into the live turn now, else ahead of the next message. The window
    // is fresh again for the pre-compaction reminder.
    if (event.type === 'compaction' && event.phase === 'done') {
      this.noteCompaction(sessionId)
      this.notesReminded.delete(sessionId)
      // Inside a bound: a master's notes had grown to 196 KB, sent back whole into every fresh window (shared/notes.ts boundNotes).
      const text = this.notes.textFor(sessionId)
      if (text) this.whisper(sessionId, notesAfterCompaction(boundNotes(text, NOTES_AFTER_COMPACTION_MAX, this.notes.pathOf(sessionId))))
      // A Codex or Muse master read its playbook in its first message, which the squeeze took: it reads it whole next time.
      const meta = this.store.getSession(sessionId)
      if (meta && meta.provider !== 'claude' && meta.provider !== 'antigravity' && this.topMaster(sessionId)) this.playbook.forget(sessionId)
    }
    // What the running turn did, for the post-commit reminder: a shell
    // call that commits or merges, and whether update_notes ran.
    if (event.type === 'tool-call' || event.type === 'assistant-text') this.outputs.set(sessionId, (this.outputs.get(sessionId) ?? 0) + 1)
    if (event.type === 'tool-call') {
      if (isPostStatusCall(event.name)) {
        this.turnPosted.add(sessionId)
        this.quietReplies.posted(sessionId)
        this.dropNotices(sessionId, (t) => t === STATUS_QUIET_LINE)
      }
      if (isNotesCall(event.name)) this.turnNoted.add(sessionId)
      else if (isCommitCall(event.name, event.input)) this.turnCommitted.add(sessionId)
      // Work is an edit or a commit that went through (its result clean), never a call alone: a read or a denied edit
      // arms no pass.
      // A patch counts whole, its deletions too (editPaths leaves those out for Work's record of edits).
      if (!event.partial && (event.name === 'apply_patch' || event.name === 'Delete' || editPaths(event.name, event.input).length > 0 || isCommitCall(event.name, event.input))) {
        const calls = this.workCalls.get(sessionId) ?? new Set<string>()
        this.workCalls.set(sessionId, calls.add(event.callId))
      }
      // Any other work ends a notes streak (the call's duplicate rows are harmless here); a status post is a note too.
      if (!isNotesCall(event.name) && !isNoteDecisionCall(event.name) && !isPostStatusCall(event.name)) this.notesStreaks.delete(sessionId)
    }
    if (event.type === 'tool-result' && this.workCalls.get(sessionId)?.delete(event.callId) && !event.isError) this.turnWorked.add(sessionId)
    // The thread already has its "needs sign-in" row: the harness's own
    // report of the same 401 adds nothing.
    if (event.type === 'error' && this.signIns.has(sessionId) && UNAUTHORIZED_WORDING.test(event.message)) return
    // The user hit Stop: the driver reports the cut-off turn as an error
    // ("turn ended: …") — stamp it so it reads as a stop, not a failure.
    if (event.type === 'error' && this.stopping.has(sessionId)) {
      event = { ...event, stopped: true }
    }
    // A failure (never a stop) carries the host's verdict from here on; a
    // driver that already classified keeps its own. A "turn ended:" row
    // the person did not stop is the CLI's own limit or error (turn_ended).
    if (event.type === 'error' && !event.stopped) {
      const owner = this.row(sessionId)
      const classified = event.failure ?? this.classify(sessionId, event)
      // A usage cap's stop says what the limits strip's presses read, by the picture now (limitNow).
      const failure = classified.limit && owner ? { ...classified, limit: this.limitNow(owner, classified.limit) } : classified
      // The switcher and the offered rule see a Google account agy refused at once, not at the next check.
      if (classified.kind === 'oauth_expired' && owner?.provider === 'antigravity' && owner.account) this.agySignedOut?.(owner.account)
      // An account Codex could not set up leaves routing until it answers again; he hears of it once, by name.
      if (failure.kind === 'account_setup' && failure.account && owner) this.accountSetupFault(owner, failure.account, event.message)
      // A failure the host can resume by itself is a stop on its books, and the row says what it is owed (limitResume.ts).
      this.limitReasons.delete(sessionId)
      this.resumeAvoid.delete(sessionId)
      this.failureGen.set(sessionId, (this.failureGen.get(sessionId) ?? 0) + 1)
      const resume = this.resumer.stopped(sessionId, failure, { limitKnown: !!this.limits && !!owner && limitProviderOf(owner) !== null })
      event = { ...event, failure: { ...failure, ...(resume ? { resume } : {}), at: Date.now() } }
      // With no account of its provider left for its model, the thread hears it as its next turn opens, in the one
      // line its parent hears at the settle (`noRoomLine`): it chooses what to do, the app chooses no model for it.
      queueMicrotask(() => {
        const line = this.closed ? null : this.noRoomLine(sessionId)
        if (line) this.holdNotice(sessionId, line)
      })
    }
    // The settle that ends a stopped turn: what is parked for the thread
    // (its subagents' reports) waits for its next turn instead of starting one.
    // The driver's own `watching` settle (a task or cron still alive) ends a stopped turn the same way (R2-S3).
    const stoppedSettle = event.type === 'status' && (event.status === 'idle' || event.status === 'watching') && this.stopping.has(sessionId)
    // A master he stopped holds its report wakes until his next send takes them, by his Stop's mark written at the
    // press (R2-S3, R3-O1, R4-S2). A stopped master the driver leaves watching (a task or cron alive) settles idle, its
    // harness put down, as his Stop on a watching master does.
    if (stoppedSettle && this.isMaster(sessionId)) {
      if (event.type === 'status' && event.status === 'watching') {
        event = { ...event, status: 'idle' }
        this.stopWatching.add(sessionId)
        // A steer's cancel receipt still on its way: the harness goes only once the receipt has had its bounded wait,
        // so a steer it cancelled is sent again once, never said failed by the teardown (R4-S1).
        if (this.awaitingReceipt.has(sessionId)) this.retireAfterReceipt.add(sessionId)
        else queueMicrotask(() => void this.dropHandle(sessionId))
      }
    }
    // Stamped on the row, as the error row of a Stop is: every fold reads it, live or rebuilt from the rows after a
    // restart (the expected times write no finish for it, whatever the harness reported of the turn).
    if (stoppedSettle && event.type === 'status') event = { ...event, stopped: true }
    // The ending turn's own record, taken here, before anything below can release the next turn (a queued send clears
    // the error mark as it starts): whether it called plan_complete, and whether it went through.
    const turnEnds =
      event.type === 'status' &&
      PHASE_STATUSES.has(this.row(sessionId)?.status ?? 'idle') &&
      (event.status === 'idle' || event.status === 'watching' || event.status === 'error' || event.status === 'stopped')
    const turnCompleted = turnEnds && takeCompletion(sessionId)
    const turnWentThrough = !stoppedSettle && !this.erroredTurns.has(sessionId)
    if (event.type === 'status' && event.status === 'starting') this.compactionTimes.delete(sessionId)
    // A new turn: its end is told to the master, so the thread is one of the batch like any other (`unreported`).
    if (event.type === 'status' && (event.status === 'starting' || event.status === 'running')) this.setUnreported(sessionId, false)
    if (event.type === 'status') {
      // The stop outlives a question's or an approval's `running` cleanup
      // and a `waiting`: the CLI's result still has to arrive.
      // A compaction that failed still lets the message behind it go (an error settle drains nothing else).
      if ((event.status === 'idle' || event.status === 'watching' || event.status === 'error' || event.status === 'stopped') && this.compactions.delete(sessionId) && event.status === 'error') {
        this.compactionFailed.add(sessionId)
        queueMicrotask(() => this.drainQueue(sessionId))
      }
      if (STOP_CLEARING_STATUSES.has(event.status) && this.stopping.delete(sessionId)) {
        if (this.stopAnswered.delete(sessionId) && event.status !== 'starting') {
          this.stopSettledAt.set(sessionId, Date.now())
          // A stopped turn that settles as an error (the stream threw) drains nothing on its own: the steers go anyway.
          if (event.status === 'error') setTimeout(() => this.drainQueue(sessionId), 0)
        }
      }
      // A settle ends the turn's phase with it, and any tool hold.
      if (!PHASE_STATUSES.has(event.status)) {
        this.phases.delete(sessionId)
        this.toolHolds.delete(sessionId)
        this.providerAnswered(sessionId)
        this.unanswered.delete(sessionId)
        // A turn that ended asleep: what was held for the sleep waits for the next message.
        this.wake(sessionId, true)
      }
      // A turn starting: a request still open from before it is none of
      // this turn's (one a CLI abandoned, a stream a dead gateway child
      // cut), so the provider wait counts only requests sent from here on.
      if (isWorking(event.status) && !isWorking(this.row(sessionId)?.status)) this.providerOpen.delete(sessionId)
      // A tune saved mid-turn waits here: the turn has settled, so the
      // harness can now reboot with the new rules (resume keeps the
      // conversation).
      // A pin that landed mid-turn waits here too (pinMoved).
      if (event.status === 'idle' || event.status === 'error') {
        const owed = this.pendingReboot.delete(sessionId)
        const kindOwed = this.kindReboot.delete(sessionId)
        if (this.pinMoved.delete(sessionId) || owed || kindOwed) void this.dropHandle(sessionId)
      }
    }
    // The task fold is taken before the insert, so a warm-up it starts
    // reads only the rows before this one (todoFoldOf); null while one
    // reads, and this row waits for it.
    const warm = this.todoFoldOf(sessionId)
    const prev = this.folds.get(sessionId) ?? toFoldRow(sessionId, newFoldState())
    const row = this.store.appendEvent(sessionId, event)
    this.keepOpenCards(sessionId, event)
    // A card raised while he had cleared this thread's need is a new need, whatever the status says.
    if (event.type === 'question-request' || event.type === 'approval-request') {
      const shown = this.store.needCardRaised(sessionId)
      if (shown) this.notifyMeta(shown, 'read')
    }
    this.spans.contentRow(row)
    this.lastActivity.set(sessionId, row.ts)
    if (event.type === 'user-text') this.lastUserSeq.set(sessionId, row.seq)
    let tasksMoved = false
    let recoveryMoved = false
    let failureMoved = false
    // A goal event pushes meta so the prompt-bar indicator flips without
    // a status change.
    let goalMoved = false
    if (warm) {
      const before = tallyOf(warm)
      foldTodo(warm, event, row.ts)
      const after = tallyOf(warm)
      tasksMoved = before?.done !== after?.done || before?.total !== after?.total || before?.current !== after?.current
      const afterRecovery = foldContinuableError(prev.canContinue, event)
      recoveryMoved = prev.canContinue !== afterRecovery
      const afterFailure = foldFailure(prev.failure ?? null, event)
      failureMoved = (prev.failure ?? null) !== afterFailure
      goalMoved = event.type === 'goal'
      // The task snapshot rides along at turn edges and when the list moved;
      // between them the row keeps an older one, which says where it stands.
      const snapshot = tasksMoved || event.type === 'status' || event.type === 'turn-complete' || event.type === 'user-text'
      const next: FoldRow = {
        sessionId,
        foldedSeq: row.seq,
        foldVersion: FOLD_VERSION,
        tasks: after,
        goal: foldGoal(prev.goal, event, row.ts),
        canContinue: afterRecovery,
        failure: afterFailure,
        todo: snapshot ? serializeTodo(warm, row.seq) : (prev.todo ?? null)
      }
      // Nearly every row changes no fold output, only the watermark and the
      // task snapshot, which says its own seq: those wait for the timer, and
      // after a crash the boot sweep reads the log again. A moved output
      // (what the sidebar shows) lands in the transaction of the row that
      // moved it, so neither is ever stored without the other.
      this.deferFold(next)
      if (tasksMoved || goalMoved || recoveryMoved || failureMoved) this.store.flushEvents(() => this.putFold(next))
    } else this.warming.get(sessionId)?.live.push(row)
    // A finished first turn upgrades the sliced-first-message title to a
    // generated one (fire-and-forget; the slice stays if the call fails).
    if (event.type === 'turn-complete') this.maybeRetitle(sessionId)
    if (event.type === 'turn-complete' || (event.type === 'status' && (event.status === 'idle' || event.status === 'error'))) this.steersSettled(sessionId)
    // The calls a steer may move aside; one the model starts with a steer still unread is timed from here.
    this.callsInFlight.observe(sessionId, event, row.ts)
    if (this.openCalls.observe(sessionId, event)) this.onCallEnded?.(sessionId)
    // A wait the model starts on a task that ended as it wrote the call.
    this.endWaits(sessionId, this.waitEnds.observe(sessionId, event, this.watching.get(sessionId) ?? [], row.ts))
    // The commands the open turn waits on, as rows of what it runs; a task that settled, kept a while with how it ended.
    // A row that leaves (its command returned) or an ending that arrives is said at once, not at the next push.
    const closed = this.runsInFlight.closed(sessionId, event, row.ts)
    let runsMoved = closed.length > 0
    if (this.runsInFlight.observe(sessionId, event, row.ts)) this.runsMoved?.()
    // A command of the open turn that was a row stays a while as what just ended, so a reader of its output keeps
    // it and sees how it ended (its call's row is the transcript's record; this adds none). Never one that only
    // moved to the background: the harness lists that as a task, or its result says it runs on.
    for (const { item, status } of closed) {
      const moved = (this.watching.get(sessionId) ?? []).some((t) => t.callId === item.callId) || (event.type === 'tool-result' && detached(event.output))
      if (!moved) this.endedRuns.note(sessionId, item, status, row.ts)
    }
    if (closed.length) this.runsMoved?.()
    if (event.type === 'background-task') {
      // The harness often drops a task from its live list just before it says how it ended (claude's task_updated,
      // muse): what the list dropped a moment ago is still known here.
      const task = this.watching.get(sessionId)?.find((t) => t.id === event.taskId) ?? this.endedRuns.takeDropped(sessionId, event.taskId, row.ts)
      const ended = task ?? { id: event.taskId, label: event.description, kind: 'other' as const, startedAt: row.ts }
      this.endWaits(sessionId, this.waitEnds.settled(sessionId, { task: ended, status: event.status }, this.watching.get(sessionId) ?? [], row.ts))
      if (task) {
        this.endedRuns.note(sessionId, task, event.status, row.ts)
        this.runsMoved?.()
        runsMoved = true
      }
    } else if (event.type === 'background-tasks') {
      if (event.items) {
        const next = new Set(event.items.map((t) => t.id))
        this.endedRuns.dropped(sessionId, (this.watching.get(sessionId) ?? []).filter((t) => !next.has(t.id)), row.ts)
      }
      this.runsMoved?.()
    }
    if (event.type === 'status' && event.status !== 'running' && event.status !== 'waiting' && event.status !== 'starting') {
      this.landings.delete(sessionId)
      this.awaitSince.delete(sessionId)
      // The turn ended under a wait still in flight: what the thread does next is not that wait's.
      for (const wait of this.helperWaits.get(sessionId) ?? []) {
        wait.stale = true
        const waiting = wait.back
        wait.back = null
        waiting?.()
      }
    }
    // A turn running again after an approval too: its command starts now (the row's status is written below).
    if (event.type === 'tool-call' && !event.parentCallId) this.armSteerMove(sessionId)
    else if (event.type === 'status' && event.status === 'running') this.armSteerMove(sessionId, 'running')
    // Track "where it's at" for the tabs; a change on a non-status event
    // pushes its own meta update (status events notify below regardless).
    // A send's `running` (and the `starting` before it) keeps the turn's
    // live phase: the strip reads "Starting the CLI" through the boot.
    // A compaction is the activity from its start to its outcome or the
    // turn's end; a `running` meanwhile (a message sent mid-compaction)
    // keeps it, and an outcome with none open (a done after a pause)
    // changes nothing. A `running` on a row already running (a driver's
    // word for a steer into its open turn) keeps the turn's own word: the
    // call it runs, which the steer waits behind, never Thinking.
    let compactionClosed = false
    if (event.type === 'compaction') {
      if (event.phase === 'start') this.compacting.add(sessionId)
      else compactionClosed = this.compacting.delete(sessionId)
    } else if (event.type === 'status' && !PHASE_STATUSES.has(event.status)) this.compacting.delete(sessionId)
    const kept = event.type === 'status' && (event.status === 'running' || event.status === 'starting') ? this.phases.get(sessionId) : undefined
    const repeated = event.type === 'status' && event.status === 'running' && persisted?.status === 'running'
    const act =
      event.type === 'compaction'
        ? event.phase === 'start'
          ? COMPACTING_ACTIVITY
          : compactionClosed
            ? THINKING_ACTIVITY
            : undefined
        : event.type === 'status' && this.compacting.has(sessionId)
          ? COMPACTING_ACTIVITY
          : kept
            ? activityOf(kept, sessionScopeOf(this.row(sessionId) ?? {}) === 'work')
            : repeated
              ? undefined
              : activityOf(event)
    const actMoved = act !== undefined && act?.text !== this.activities.get(sessionId)?.text
    if (actMoved) {
      if (act === null) this.activities.delete(sessionId)
      else this.activities.set(sessionId, act)
    }
    // What a watching thread waits on, for the header line. Any settle
    // (idle, error, done) ends the wait whatever the driver last listed.
    let watchMoved = false
    if (event.type === 'background-tasks') {
      // An old driver's row (replayed) has only the strings: each is a task.
      const items =
        event.items ?? event.tasks.map((label, i) => ({ id: `task:${i}`, label, kind: 'other' as const, startedAt: row.ts }))
      watchMoved = JSON.stringify(this.watching.get(sessionId) ?? []) !== JSON.stringify(items)
      if (items.length) this.watching.set(sessionId, items)
      else this.watching.delete(sessionId)
    } else if (
      event.type === 'status' &&
      (event.status === 'idle' || event.status === 'error' || event.status === 'done')
    ) {
      this.watching.delete(sessionId)
    }
    if ((actMoved || tasksMoved || goalMoved || recoveryMoved || failureMoved || watchMoved || runsMoved) && event.type !== 'status') {
      const meta = this.row(sessionId)
      if (meta) this.notifyMeta(meta)
    }
    let settleToReport: SessionMeta | null = null
    // Whether that report is parked with no wake: decided for this settle alone (a quiet watch), never carried over.
    let holdSettle = false
    // Status events also update the session row (drives the sidebar).
    // busySince anchors the "working for" timers: it is set when a stretch
    // of work begins and holds through steers and queue drains, so the
    // clock counts from the first message, not the latest wake-up. A turn
    // that starts from a settled row (watching, error or stopped) is a new
    // stretch and counts from its own start: a wake-up from a watch, a
    // Continue after a failure. Only a turn that died mid-stream carries
    // its elapsed on, through resumeStopped's own stamp after this row.
    if (event.type === 'status') {
      const cur = this.row(sessionId)
      // A queued row is a turn waiting to start: a retry queued after a
      // failure (error → queued → starting) counts from its queueing too.
      const fresh =
        (event.status === 'running' || event.status === 'starting' || event.status === 'queued') &&
        (cur?.status === 'watching' || cur?.status === 'error' || cur?.status === 'stopped')
      const busySince =
        event.status === 'idle'
          ? (this.queues.get(sessionId)?.length ?? 0) > 0
            ? (cur?.busySince ?? null)
            : null
          : fresh
            ? row.ts
            : (cur?.busySince ?? row.ts)
      if (event.status !== 'watching') {
        this.watchingSince.delete(sessionId)
        this.parked.delete(sessionId)
      } else if (cur?.status !== 'watching' || !this.watchingSince.has(sessionId)) this.watchingSince.set(sessionId, row.ts)
      // A turn starting takes the origin its send or resume left; a turn the
      // harness started itself (a wake, a report) is the app's.
      if ((event.status === 'starting' || event.status === 'running') && TURN_EDGE.has(cur?.status)) {
        this.bumpSteerEra(sessionId)
        // A completion some earlier turn left (one Pause or a teardown cut off) is never this turn's.
        takeCompletion(sessionId)
        // What this turn does is its own: no mark of work from one before it, and the plan's file as the turn finds it.
        this.turnWorked.delete(sessionId)
        this.workCalls.delete(sessionId)
        this.snapshotPlan(sessionId)
        // The turn's own end says what its listeners hear.
        this.quietWatches.delete(sessionId)
        const by = this.nextTurnBy.get(sessionId) ?? 'app'
        this.nextTurnBy.delete(sessionId)
        this.turnBy.set(sessionId, by)
      }
      const next = this.store.updateSession(sessionId, { status: event.status, busySince })
      if (next) this.notifyMeta(next)
      // The parent's live subagents and a master's batch count change with
      // this row's status: push them again (the root already went out above).
      if (next && cur?.status !== next.status) this.notifyWaiters(next)
      // The ledger of threads mid-turn (resumeAfterBoot.ts): a row while a
      // harness works the turn, gone the moment it settles, so a boot after
      // any kind of death knows exactly what to bring back.
      if (event.status === 'running' || event.status === 'starting' || masterWatch) this.recordMidTurn(sessionId, row.ts)
      else if (!(event.status === 'queued' && this.store.owedStart(sessionId)?.kind === 'boot')) {
        this.store.clearResumeAfterBoot([sessionId])
      }
      // Live change stream (M22): watchers follow running sessions.
      if (next) liveDiffOnStatus(this, next, cur?.status)
      this.watchConfig(sessionId, event.status)
      // A master that handed its work to a successor: the turn that asked has settled, so the mark is spent. It is
      // archived only when that turn ends idle with nothing after it (no queued message, parked report or pass) and
      // its batch is still closed; read before the settle below releases what waits.
      if ((event.status === 'idle' || event.status === 'watching' || event.status === 'error') && this.store.getSetting(HANDOVER_PREFIX + sessionId)) {
        const quiet = !(this.queues.get(sessionId)?.length) && !(this.pendingReports.get(sessionId)?.length) && !this.passPending.has(sessionId)
        // The one durable archive: owed on disk until it ran (archiveOld), so a restart in its teardown finishes it.
        if (event.status === 'idle' && quiet && !batches()?.unfinished(sessionId)) this.store.setSetting(ARCHIVE_PREFIX + sessionId, this.store.getSetting(HANDOVER_PREFIX + sessionId))
        this.store.setSetting(HANDOVER_PREFIX + sessionId, null)
        if (this.store.getSetting(ARCHIVE_PREFIX + sessionId)) this.archiveOld(sessionId)
      }
      // A settled turn runs the pending completed-turn pass first; only a
      // fully settled session (pass included) releases queued messages. A
      // settle into watching (background tasks live, or a master's open
      // batch) is a settle too: the harness is idle behind its work, so the
      // reports parked for it and then the person's next message go in as
      // turns of their own, as they would on idle.
      if (event.status === 'idle' || event.status === 'watching') {
        const pass = this.passActive.has(sessionId) ? null : this.passPending.get(sessionId)
        this.passActive.delete(sessionId)
        // His Stop goes ahead of every host-only send: no pass and no notes reminder open a turn of their own (a
        // Codex turn completes even when stopped, arming both); each stays owed for the next turn he permits (R4-S3).
        const stopStands = stoppedSettle || this.stopMarked(sessionId)
        if (stopStands) {
          // The person's queued text still goes in (carrying the reports); nothing else wakes it.
          if ((this.queues.get(sessionId)?.length ?? 0) > 0) this.drainQueue(sessionId)
        } else if (pass) {
          this.passPending.delete(sessionId)
          void this.runTurnPass(sessionId, pass)
        } else if (this.notesDue.delete(sessionId) && !this.notesReminderSent.has(sessionId) && !this.notedRecently(sessionId)) {
          // A commit without a notes update: the reminder is its own short
          // turn when nothing else waits, else a line ahead of what does.
          this.notesReminderSent.add(sessionId)
          const busy = (this.queues.get(sessionId)?.length ?? 0) > 0 || (this.pendingReports.get(sessionId)?.length ?? 0) > 0
          if (busy) {
            this.holdNotice(sessionId, NOTES_REMINDER_COMMIT)
            this.drainSettled(sessionId)
          } else void this.runNotesReminder(sessionId)
        } else {
          this.drainSettled(sessionId)
        }
        // Away read again at a master's settle: the night order that came while its turn ran and did not go in (a
        // Codex or Muse turn the line could not enter) wakes its open batch now, at the turn's end at the latest.
        if (event.status === 'watching' && !stoppedSettle && !this.draining.has(sessionId) && this.awayFor(sessionId) && !(this.awayToldAs.get(sessionId) ?? false))
          this.drainReports(sessionId, { wake: true })
      }
      if (event.status === 'error') {
        this.passPending.delete(sessionId)
        this.passActive.delete(sessionId)
      }
      // Dormant supervision: a subagent leaving "running" wakes its parent
      // with an automatic report — immediately when the parent is idle,
      // queued behind its current work otherwise. Skipped when a
      // wait_for_agent already covers this child. running → watching IS a
      // settle (the reply is complete; the report says what it still
      // waits on) and watching → idle adds nothing; a watching child that
      // errors, stops (its harness died) or asks something reports again.
      // A root thread of a master's batch (masterId) wakes the master the
      // same way, and the thread that started it (startedBy) too, once
      // each; a settle is one report per listener whoever sent the message
      // that started the turn, the master included.
      if (next && settleTargets(next).length > 0 && isSettleReport(cur?.status, event.status)) {
        // A root thread woken by its own work (its command's end, a reminder) that ends the turn still watching,
        // with nobody having written to it since its listeners last heard: nothing for them to do, so no wake
        // (quietWakes.ts quietWatchSettle): the report is parked for their next wake. A prototype showing looks
        // always tells: its master shows them on.
        settleToReport = next
        holdSettle = quietWatchSettle(next, event.status, this.writtenSince.get(sessionId)) && !prototypeLooksLines(next)
        if (holdSettle) this.quietWatches.add(sessionId)
        else {
          this.quietWatches.delete(sessionId)
          this.writtenSince.set(sessionId, false)
        }
      } else if (next && cur?.status === 'watching' && event.status === 'idle' && this.quietWatches.has(sessionId) && settleTargets(next).length > 0) {
        // Its watch ended with no turn after a settle its listeners were not woken for: they hear the end now.
        this.quietWatches.delete(sessionId)
        settleToReport = next
        this.writtenSince.set(sessionId, false)
      }
      // The bit lasts only while that quiet watch does.
      if (event.status !== 'watching') this.quietWatches.delete(sessionId)
      // A planning thread settling with a complete plan runs the plan flow: the build starts when the settings say so,
      // and whoever started the plan hears of it. A batch thread's master hears of it through that one report, not
      // two. Only on the host's record that this turn called plan_complete (takeCompletion), and only when the turn
      // went through: its end takes that record however it ends, so a turn that failed or was stopped after the call
      // starts nothing, now or at the next turn's settle. A stamp from an earlier turn starts nothing either.
      if (turnCompleted && turnWentThrough && isPlanSettle(cur?.status, event.status, next)) {
        if (!next!.parentId) settleToReport = null
        void settlePlan(this.planFlow(), next!).catch((error) => {
          console.warn(`[plans] settle for ${sessionId} failed: ${error instanceof Error ? error.message : String(error)}`)
        })
      }
    }
    // Track disk-writing tools in flight — the live change stream's
    // ownership source. Partial calls open early (execution starts later,
    // so the window is a harmless superset); the result closes.
    // A Work subagent's own edits: named at the final call, told once the result lands clean (never guessed from a shell).
    if (this.harnessEdited && event.type === 'tool-call' && !event.partial) {
      const paths = editPaths(event.name, event.input)
      if (paths.length) {
        let edits = this.editCalls.get(sessionId)
        if (!edits) this.editCalls.set(sessionId, (edits = new Map()))
        edits.set(event.callId, paths)
      }
    } else if (event.type === 'tool-result') {
      const edits = this.editCalls.get(sessionId)
      const paths = edits?.get(event.callId)
      if (paths) {
        edits!.delete(event.callId)
        if (!event.isError) {
          try {
            this.harnessEdited?.(sessionId, paths)
          } catch (err) {
            console.warn(`[working] an edit of ${sessionId} was not kept: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      }
    } else if (event.type === 'status' && event.status !== 'running' && event.status !== 'waiting') this.editCalls.delete(sessionId)
    if (event.type === 'tool-call' && DISK_TOOLS.has(event.name)) {
      let calls = this.diskToolCalls.get(sessionId)
      if (!calls) {
        calls = new Map()
        this.diskToolCalls.set(sessionId, calls)
      }
      if (!calls.has(event.callId)) calls.set(event.callId, null)
    } else if (event.type === 'tool-result') {
      const calls = this.diskToolCalls.get(sessionId)
      if (calls?.get(event.callId) === null) calls.set(event.callId, row.ts)
    } else if (event.type === 'status' && event.status !== 'running' && event.status !== 'waiting') {
      // Turn boundary: close anything still open (a died turn never sends
      // results) and drop entries long past the grace. 'waiting' is not a
      // boundary: a supervised tool call sits open behind its approval and
      // writes only after the user allows it.
      const calls = this.diskToolCalls.get(sessionId)
      if (calls) {
        for (const [id, closed] of calls) {
          if (closed === null) calls.set(id, row.ts)
          else if (row.ts - closed > 60_000) calls.delete(id)
        }
      }
    }
    // An error event taints the whole turn (drivers emit it and still
    // settle with status idle — seen with usage-limit errors).
    if (event.type === 'error') {
      this.erroredTurns.add(sessionId)
      this.passPending.delete(sessionId)
      // The account and window the refusal was classified on (the gateway's, when it saw it), the row's as the fallback:
      // one refusal charges one account, the one that refused.
      if (event.limit && !event.stopped) this.onLimitError(sessionId, event.failure?.limit?.window ?? event.limit.window, event.failure?.account ?? null)
      if (!event.stopped && event.failure?.roomElsewhere === false) this.holdForCap(sessionId, event.failure.account)
      // His Stop ended the turn the timer watched: the retry ends with it (a steer the harness cancelled is answered
      // on its own path, answerAfterStop).
      if (event.message === FIRST_OUTPUT_SILENCE && !event.stopped) {
        this.recoverSilence(sessionId)
        this.retireSilent(sessionId)
      }
    }
    // A limited session settling lets its pending switch continue the tree;
    // one moving again by other means no longer waits on it.
    // The turn a resume held its account for has settled: the gateway picks for the thread as it always does again.
    if (event.type === 'status' && this.heldRoutes.has(sessionId) && (event.status === 'idle' || event.status === 'error' || event.status === 'watching' || event.status === 'stopped'))
      this.releaseHeldRoute(sessionId)
    if (event.type === 'status' && this.limited.has(sessionId)) {
      if (event.status === 'idle' || event.status === 'error' || event.status === 'watching') this.continueAfterLimit(sessionId)
      else if (event.status === 'running') this.limited.delete(sessionId)
    }
    // Shared context (M8): a finished turn refreshes the thread's mirror.
    if (event.type === 'turn-complete') {
      // A root code thread that committed or merged this turn without touching
      // its notes owes a reminder turn once it settles (idle below). A Work
      // thread is never told of commits: its notes speak of no git.
      if (this.turnCommitted.has(sessionId) && !this.turnNoted.has(sessionId) && !persisted?.parentId && sessionScopeOf(persisted ?? {}) !== 'work') {
        this.notesDue.add(sessionId)
      }
      this.turnCommitted.delete(sessionId)
      this.turnNoted.delete(sessionId)
      // A top master that ended QUIET_REPLIES replies without a status hears so at its next wake (never a turn).
      if (this.topMaster(sessionId) && this.quietReplies.turnEnded(sessionId, this.turnPosted.has(sessionId))) {
        // One line about its status, never two: the quiet line stands in for a stale one still held.
        this.dropNotices(sessionId, (t) => t === STATUS_STALE_LINE)
        this.holdNotice(sessionId, STATUS_QUIET_LINE)
      }
      this.turnPosted.delete(sessionId)
    }
    // A completed plan is open again once a turn changed its file (by any tool, a shell's too), never because a message
    // came: a question answered leaves it complete. Read at the turn's end, whichever way it ends.
    if (event.type === 'turn-complete' || (event.type === 'status' && (event.status === 'idle' || event.status === 'error' || event.status === 'stopped' || event.status === 'watching'))) {
      this.reopenIfPlanChanged(sessionId)
    }
    // A sister keeps no mirror file and gets no turn pass: nothing the host writes reaches another thread or starts her turn.
    const sister = this.store.sisterOf(sessionId) !== null
    if (event.type === 'turn-complete' && persisted?.status !== 'paused') {
      if (!sister && this.row(sessionId)?.projectId) scheduleMirror(this, sessionId)
      const asked = this.askTurns.delete(sessionId)
      const worked = this.turnWorked.delete(sessionId)
      if (!this.erroredTurns.has(sessionId)) {
        if (!sister && !asked && worked) this.armTurnPass(sessionId)
        // A turn went through: the sign-in works again, so a later 401 posts afresh.
        this.signIns.delete(sessionId)
      }
    }
    // A turn that ends with no turn-complete (a Stop, an error) leaves no mark of work for the next one.
    if (event.type === 'status' && (event.status === 'idle' || event.status === 'error' || event.status === 'stopped')) {
      this.turnWorked.delete(sessionId)
      this.workCalls.delete(sessionId)
    }
    // Every row moves the thread's clock: the meta's lastEventAt ("nothing for 3 h").
    this.lastActivity.set(sessionId, Math.max(this.lastActivity.get(sessionId) ?? 0, row.ts))
    for (const listener of this.subscribers.get(sessionId) ?? []) listener(row)
    const trialRow = isTrial(sessionId)
    for (const listener of sister ? this.sisterEventListeners : this.eventListeners) if (!trialRow || this.trialSeers.has(listener)) listener(row)
    // No one watches an attempt: its question is answered at once, never left waiting on him (modelTests/fence.ts).
    if (trialRow && event.type === 'question-request') {
      const answers = event.questions.map(() => [TRIAL_NO_ANSWER])
      queueMicrotask(() => void this.answer(sessionId, event.requestId, answers).catch(() => {}))
    }
    // Nor does anyone press Allow: an attempt whose access asks first (his New threads setting; a fenced one never
    // asks) is told no at once and goes on, never left waiting on a card nobody sees.
    if (trialRow && event.type === 'approval-request') {
      queueMicrotask(() => void this.approve(sessionId, event.requestId, false, TRIAL_NO_APPROVAL).catch(() => {}))
    }
    // A subagent stopped with its tree reports to no one: its parent was
    // stopped by the same Stop, and the report would wake it again.
    if (settleToReport && !this.quietSettles.delete(settleToReport.id)) notifyParentOfSettle(this, settleToReport, { hold: holdSettle })
  }

  // ── research boards (sources harvested from the agent tree) ─────────

  /** The research thread this session's ancestor chain roots in, if any. */
  researchRootOf(sessionId: string): SessionMeta | null {
    const root = this.row(this.rootSessionOf(sessionId))
    return root?.threadType === 'research' ? root : null
  }

  private researchSeenOf(rootId: string): Map<string, { callId: string; claimed: boolean }> {
    let seen = this.researchSeen.get(rootId)
    if (!seen) {
      seen = new Map()
      this.researchSeen.set(rootId, seen)
    }
    return seen
  }

  /** A final tool call in a research tree becomes a research-source event
   *  on the root: WebSearch/web_search board their query, WebFetch its
   *  url, and a Bash/shell command that runs curl or wget boards every
   *  public url it names (codex has no fetch tool; it reads through curl).
   *  Deduped per (agent, query/url); callIds are prefixed with the calling
   *  session so agents' "call_1"s never collide in one log. */
  private harvestResearchCall(
    sessionId: string,
    event: Extract<AgentEvent, { type: 'tool-call' }>
  ): void {
    const isSearch = /^(websearch|web_search)$/i.test(event.name)
    const isFetch = /^(webfetch|web_fetch)$/i.test(event.name)
    const isShell = /^(bash|shell)$/i.test(event.name)
    if (!isSearch && !isFetch && !isShell) return
    const root = this.researchRootOf(sessionId)
    if (!root) return
    const input = (
      event.input && typeof event.input === 'object' ? event.input : {}
    ) as Record<string, unknown>
    const agentLabel = this.row(sessionId)?.title ?? 'research'
    const callId = `${sessionId}:${event.callId}`
    // A web step that opened a page (Codex's openPage, findInPage) boards its url as a fetch does.
    const opened = isSearch && typeof input.url === 'string' ? input.url.trim() : ''
    if (opened) this.boardUrl(root.id, sessionId, agentLabel, callId, opened, true)
    else if (isSearch) {
      const query = typeof input.query === 'string' ? input.query.trim() : ''
      const seen = this.researchSeenOf(root.id)
      if (!query || seen.has(`q:${sessionId}:${query}`)) return
      seen.set(`q:${sessionId}:${query}`, { callId, claimed: false })
      this.append(root.id, { type: 'research-source', callId, query, agentId: sessionId, agentLabel })
    } else if (isFetch) {
      const url = typeof input.url === 'string' ? input.url.trim() : ''
      if (url) this.boardUrl(root.id, sessionId, agentLabel, callId, url, true)
    } else {
      const urls = shellReadUrls(typeof input.command === 'string' ? input.command : '')
      // One url: its result can carry the page title. Several: bare rows.
      urls.forEach((url, i) =>
        this.boardUrl(
          root.id,
          sessionId,
          agentLabel,
          urls.length === 1 ? callId : `${callId}:${i}`,
          url,
          urls.length === 1
        )
      )
    }
  }

  /** One consulted url on the root's board, once per agent. */
  private boardUrl(
    rootId: string,
    sessionId: string,
    agentLabel: string,
    callId: string,
    url: string,
    enrichTitle: boolean
  ): void {
    const seen = this.researchSeenOf(rootId)
    const key = `u:${sessionId}:${url}`
    if (seen.has(key)) return
    seen.set(key, { callId, claimed: false })
    if (enrichTitle) this.researchFetches.set(callId, { rootId, url, agentId: sessionId, agentLabel })
    this.append(rootId, { type: 'research-source', callId, url, agentId: sessionId, agentLabel })
  }

  /** cite_source: a claim pinned to a source. A url this agent already
   *  boarded (fetch or shell read) and has not cited yet gets the claim on
   *  its own row — the same callId, which the fold treats as enrichment;
   *  anything else is a fresh row with a `cite:` callId that no restart can
   *  repeat. Refuses outside a research tree. */
  citeSource(sessionId: string, args: CiteSourceArgs): string {
    const root = this.researchRootOf(sessionId)
    if (!root) {
      return 'refused: cite_source only works inside a research thread or its subagents; this thread is not one.'
    }
    const url = args.url.trim()
    const claim = args.claim.trim().replace(/\s+/g, ' ').slice(0, CITE_CLAIM_MAX)
    if (!url || !claim) return 'refused: url and a one-line claim are both required.'
    const title = args.title?.trim() || undefined
    const agentLabel = this.row(sessionId)?.title ?? 'research'
    const seen = this.researchSeenOf(root.id)
    const key = `u:${sessionId}:${url}`
    const row = seen.get(key)
    const merged = row !== undefined && !row.claimed
    const callId = merged ? row.callId : `cite:${nanoid(8)}`
    if (merged) row.claimed = true
    else if (!row) seen.set(key, { callId, claimed: true })
    this.append(root.id, {
      type: 'research-source',
      callId,
      url,
      agentId: sessionId,
      agentLabel,
      claim,
      ...(title ? { title } : {})
    })
    return `cited ${url}${merged ? ' (on its fetched row)' : ''}`
  }

  /** A boarded fetch's (or single-url shell read's) result upgrades its
   *  row in place (same callId, now with a title) when one is recoverable
   *  from the output — the whole output: raw HTML puts <title> past any
   *  short head. */
  private harvestResearchTitle(
    sessionId: string,
    event: Extract<AgentEvent, { type: 'tool-result' }>
  ): void {
    const callId = `${sessionId}:${event.callId}`
    const pending = this.researchFetches.get(callId)
    if (!pending) return
    this.researchFetches.delete(callId)
    if (event.isError) return
    const out = event.output
    const m =
      out.match(/<title[^>]*>\s*([^<]{1,200}?)\s*<\/title>/i) ??
      out.match(/^#\s+(.{1,200})$/m) ??
      out.match(/^Title:\s*(.{1,200})$/im)
    const title = m?.[1]?.replace(/\s+/g, ' ').trim()
    if (!title) return
    this.append(pending.rootId, {
      type: 'research-source',
      callId,
      url: pending.url,
      agentId: pending.agentId,
      agentLabel: pending.agentLabel,
      title
    })
  }

  subscribe(sessionId: string, listener: SessionListener): () => void {
    let set = this.subscribers.get(sessionId)
    if (!set) {
      set = new Set()
      this.subscribers.set(sessionId, set)
    }
    set.add(listener)
    return () => set.delete(listener)
  }

  /** A master posted an update of its own (a tool's post that moved its status); `summary`: it is the summary he
   *  asked for. The notifier tells him of that one alone. */
  onMasterPost(listener: (masterId: string, line: string, summary: boolean) => void): () => void {
    this.masterPostListeners.add(listener)
    return () => this.masterPostListeners.delete(listener)
  }
  private masterPostListeners = new Set<(masterId: string, line: string, summary: boolean) => void>()

  /** Every persisted row, any session: one listener for the whole registry. */
  /** `trials`: this listener hears model-test attempts too (modelTests/fence.ts); every other one never does. */
  onEvent(listener: SessionListener, opts: { trials?: true } = {}): () => void {
    this.eventListeners.add(listener)
    if (opts.trials) this.trialSeers.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  /** `trials`: as `onEvent`'s. The scheduler and the runner hear attempts; his lists, pushes and notices never do. */
  onMeta(listener: MetaListener, opts: { trials?: true } = {}): () => void {
    this.metaListeners.add(listener)
    if (opts.trials) this.trialSeers.add(listener)
    return () => this.metaListeners.delete(listener)
  }

  /** A sister's rows and metas (docs/agents/sister.md): the only listeners that hear of her. `onMeta` and `onEvent` never do. */
  onSisterMeta(listener: MetaListener): () => void {
    this.sisterMetaListeners.add(listener)
    return () => this.sisterMetaListeners.delete(listener)
  }
  onSisterEvent(listener: SessionListener): () => void {
    this.sisterEventListeners.add(listener)
    return () => this.sisterEventListeners.delete(listener)
  }
  private readonly sisterMetaListeners = new Set<MetaListener>()
  private readonly sisterEventListeners = new Set<SessionListener>()

  /** The master this session is the sister of, or null (db.ts `sisterOf`). */
  sisterOf(sessionId: string): string | null {
    return this.store.sisterOf(sessionId)
  }

  /** What rides ahead of each question to a sister (sister/reads.ts `batchNow`, sister/headStart.ts): set by the server; a sister with none hears her question alone. */
  sisterLead: ((sessionId: string) => Promise<{ text: string; /** her harness took it */ heard(): void } | null>) | null = null
  /** Whether a sister's harness may start here: her tools are served (sister/harness.ts). Closed until the server says so. */
  sisterReady: (() => boolean) | null = null

  /** The listeners that hear model-test attempts: each asked for them by name. */
  private trialSeers = new WeakSet<SessionListener | MetaListener>()

  private emitMeta(decorated: SessionMeta, producer: string): void {
    // A sister's row is heard by her own listeners alone: no list, push, notice, board or mirror hears of her.
    if (this.store.sisterOf(decorated.id)) {
      for (const l of this.sisterMetaListeners) l(decorated, producer)
      return
    }
    const trial = isTrial(decorated.id)
    for (const l of this.metaListeners) if (!trial || this.trialSeers.has(l)) l(decorated, producer)
  }

  onRemoved(listener: RemovedListener): () => void {
    this.removedListeners.add(listener)
    return () => this.removedListeners.delete(listener)
  }

  // ── app lines to the harness (notes reminders, the post-compaction block) ──

  /**
   * Host lines that came while the model slept by its own choice (Codex's `clock.sleep`, a persistent turn's wait
   * between checks). A line into the turn is input, and the sleep "ends early when new input arrives for the
   * active turn" (the tool's own words in codex 0.177.1): a notes reminder would wake a model that meant to sleep
   * four hours. So each waits for the sleep's end and goes then, into the turn or, if the turn ended with the
   * sleep, ahead of the next message. His own message is not held: it is meant to wake it.
   */
  private sleptLines = new Map<string, { text: string; stillTrue: () => boolean }[]>()
  private asleep(sessionId: string): boolean {
    return this.phases.get(sessionId)?.phase === 'sleeping'
  }
  private wake(sessionId: string, /** the turn ended with the sleep: no turn is left to take a line */ ended = false): void {
    const held = this.sleptLines.get(sessionId)
    if (!held) return
    this.sleptLines.delete(sessionId)
    for (const line of held) {
      if (!line.stillTrue()) continue
      if (ended) this.holdNotice(sessionId, line.text)
      else this.whisper(sessionId, line.text, line.stillTrue)
    }
  }

  /** A line from the app to the harness outside any user message (a notes
   *  reminder, the notes block, a dev-server line, a master pin notice):
   *  into the live turn when the driver can put it where the model reads it
   *  before the turn ends (DriverHandle.whisper), else held ahead of the
   *  next real message. It never starts a turn of its own: a line sent as a
   *  message raced the turn's end, ran as a turn, and kept a thread looping
   *  on update_notes (docs/box.md "Thread notes"). */
  /**
   * A host line into a live turn alone, and the driver owns its life (`untilRead`): true once it is handed to the
   * model (Claude Code: at the turn's next tool result), false when the harness does not take it or the turn ends
   * before it is read. Nothing is held for one it did not take: it is the sender's (masterRules.ts keeps what is
   * owed; the estimator's ask about a task's minutes, eta/restate.ts, speaks of a task of the turn that ended).
   * `running`: only a turn under way, not one still starting (the estimator's asks).
   */
  whisperLive(sessionId: string, text: string, running = false): Promise<boolean> {
    // Nothing of the host's reaches a sister's turn.
    if (this.store.sisterOf(sessionId)) return Promise.resolve(false)
    const handle = this.handles.get(sessionId)
    const status = this.store.getSession(sessionId)?.status
    if (!handle?.whisper || !(running ? status === 'running' : isWorking(status))) return Promise.resolve(false)
    // Asleep by its own choice: the line would end the sleep. Not taken; it is the sender's to send again.
    if (this.asleep(sessionId)) return Promise.resolve(false)
    this.lastActivity.set(sessionId, Date.now())
    return handle.whisper(text, { untilRead: true }).catch(() => false)
  }

  whisper(sessionId: string, text: string, stillTrue: () => boolean = () => true): void {
    if (this.store.sisterOf(sessionId)) return
    const status = this.store.getSession(sessionId)?.status
    const handle = this.handles.get(sessionId)
    if (this.asleep(sessionId)) {
      const held = this.sleptLines.get(sessionId) ?? []
      if (!held.some((l) => l.text === text)) held.push({ text, stillTrue })
      this.sleptLines.set(sessionId, held)
      return
    }
    if (handle?.whisper && (status === 'running' || status === 'starting')) {
      this.lastActivity.set(sessionId, Date.now())
      // A line refused mid-turn waits for the next one, unless it stopped being true meanwhile.
      const hold = (): void => {
        if (!this.closed && stillTrue()) this.holdNotice(sessionId, text)
      }
      handle.whisper(text).then((taken) => {
        if (!taken) hold()
      }, hold)
      return
    }
    this.holdNotice(sessionId, text)
  }

  // ── the master thread (CLAUDE.md "Master threads") ────────────────────

  /** A master posts at nearly every reply, so a plain post is no news: it marks nothing. The summary he asked for
   *  is, and reads unread until he looks (docs/agents/read-and-unread.md "A master's batch"). A sub-master's is its
   *  master's to pass on. */
  private masterPosted(row: SessionMeta, line: string, summary: boolean): void {
    if (!row.isMaster || row.parentId || row.archived || (row.masterId && row.masterId !== row.id)) return
    if (summary) this.markUnread([row.id])
    for (const listener of this.masterPostListeners) listener(row.id, line, summary)
  }

  /** What a master's post that names an order to summarize stands for, while that order stands (statusSummary.ts `claim`). */
  private summaryClaim: ((masterId: string, order: string) => SummarySpan | null) | null = null
  private readonly summarySpans = new Map<string, SummarySpan>()
  setSummaryClaim(claim: (masterId: string, order: string) => SummarySpan | null): void {
    this.summaryClaim = claim
  }

  /**
   * post_status with `summary: <order>`: when that order of his still stands, the line is posted as a status whose
   * row carries the span it stands for, and the answer is true. It posts though its words are the status already
   * (a master may sum its updates up in the sentence it last said): the row is what archives. False when no such
   * order stands: the caller posts it as a plain status. A write of the notes that throws writes no row.
   */
  postSummary(sessionId: string, line: string, order: string): boolean {
    const span = this.summaryClaim?.(sessionId, order) ?? null
    const row = this.row(sessionId)
    if (!span || !row) return false
    this.summarySpans.set(sessionId, span)
    try {
      this.notes.write(sessionId, withStatus(this.notes.read(sessionId).text || emptyNotes(), line), Date.now(), 'tool')
    } catch (err) {
      this.summarySpans.delete(sessionId)
      throw err
    }
    // No change of the status line wrote the row: it is written here.
    if (this.summarySpans.delete(sessionId)) {
      this.append(sessionId, { type: 'status-update', line: fitLine(line, STATUS_MAX_CHARS), summary: span })
      this.masterPosted(row, line, true)
    }
    return true
  }

  /** Has the thread finished a turn (batch.ts: an idle child is done only then)? */
  hasCompletedTurn(sessionId: string): boolean {
    // A thread that finished a turn has finished one from then on: the yes is kept. The batch asks this of every idle
    // thread of a batch at each look, and each ask of the store wrote out the waiting rows and read the fold's row.
    if (this.turnsCompleted.has(sessionId)) return true
    const done = this.store.hasCompletedTurn(sessionId)
    if (done) this.turnsCompleted.add(sessionId)
    return done
  }
  /** Threads known to have finished a turn (`hasCompletedTurn`); a removed thread leaves it. */
  private readonly turnsCompleted = new Set<string>()

  /** The thread's last turn ended on a person's Stop (batch.ts reads it as `interrupted`). */
  lastTurnStopped(sessionId: string): boolean {
    return this.store.lastTurnStopped(sessionId)
  }

  /** Has the person (or a starter) written into the thread (batch.ts: an idle child with a user turn but no completed one is stuck)? */
  /** A thread's newest `user-text` rows, newest first (db.ts `recentUserTexts`). */
  recentUserTexts(sessionId: string, limit: number): EventRow[] {
    return this.store.recentUserTexts(sessionId, limit)
  }

  hasUserText(sessionId: string): boolean {
    return this.store.hasUserText(sessionId)
  }

  /** A master no master above holds: it reads his playbook as its own block. */
  topMaster(sessionId: string): boolean {
    const meta = this.store.getSession(sessionId)
    return !!meta && isMasterSession(meta, null) && !isSubMaster(meta)
  }

  /** The `## His playbook` block a top master's prompt carries ('' for any other thread, or an empty page); building it marks it read. */
  playbookBlockFor(session: SessionMeta): string {
    const meta = this.store.getSession(session.id) ?? session
    return isMasterSession(meta, null) && !isSubMaster(meta) ? this.playbook.block(meta) : ''
  }

  /** The `<before-here>` block of a master's workspace on this computer ('' with no past batches, playbook/facts.ts). */
  beforeHereOf(sessionId: string): string {
    const key = this.awayKey(sessionId)
    return key ? beforeHereFor(key) : ''
  }

  /** Every fact the ledger counts for a workspace, named by a master's thread (a card beside the run plan's rows) or by its key (his page). */
  playbookFacts(of: { sessionId?: string; workspaceKey?: string }): Fact[] {
    const key = of.workspaceKey ?? (of.sessionId ? this.awayKey(of.sessionId) : undefined)
    return key ? factsOfWorkspace(key) : []
  }

  /** His playbook's lowest effort, read from the everywhere page (shared/playbook/floor.ts). */
  playbookFloor(): Floor {
    return floorOf(this.playbook.get(null))
  }

  /**
   * Every start on this host held to his playbook's lowest effort (shared/playbook/floor.ts): a plan's build, a restart
   * elsewhere, a start another computer relayed here, a spawn, an app_start_thread. Raised, never lowered, never
   * refused. His own pick (a window's or a device's create, `writtenByOwner`) stands as he made it. The model's ladder is
   * this host's row for it, a probed one included.
   */
  floorHeld(provider: ProviderId, model: string, asked: Reasoning, writer?: UserTextBy): { reasoning: Reasoning; note: string | null } {
    if (writer && writtenByOwner(writer)) return { reasoning: asked, note: null }
    const ladder = modelInfo(provider, model)?.reasoning ?? visibleCatalog()[provider]?.models.find((m) => m.id === model)?.reasoning ?? []
    const held = raiseStart(asked, ladder, this.playbookFloor())
    return { reasoning: held.reasoning ?? asked, note: held.note }
  }

  /** What his lowest effort did to this thread's start, once ('' when nothing): a starter's answer says it. */
  floorNoteOf(sessionId: string): string {
    const note = this.floorNotes.get(sessionId) ?? ''
    this.floorNotes.delete(sessionId)
    return note
  }

  /** His page for a scope as stored here (null: nothing set there). */
  getPlaybook(workspaceId: string | null): PlaybookPage | null {
    return this.playbook.get(workspaceId)
  }

  /** His page written here, and every master whose rules moved with it tells its batch, once (masterRules.ts pageChanged). */
  setPlaybook(workspaceId: string | null, page: PlaybookPage | null): void {
    const masters = this.everyRow().filter((s) => s.isMaster && !s.parentId && !s.archived).map((s) => s.id)
    this.masterRules.pageChanged(() => this.playbook.set(workspaceId, page), masters)
  }

  /** Is the thread a master (the pin on its row)? */
  isMaster(sessionId: string): boolean {
    const meta = this.store.getSession(sessionId)
    return !!meta && isMasterSession(meta, null)
  }

  /** A master with an open batch (children not all done, or the engine
   *  still at work) takes `watching` in place of `idle`; one the person
   *  stopped (Stop, Kill background tasks) idles for real until its next
   *  turn, after which an open batch makes its idle a watching again. */
  private masterKeepsWatching(sessionId: string): boolean {
    return !this.stopWatching.has(sessionId) && this.isMaster(sessionId) && (batches()?.open(sessionId) ?? false)
  }

  /** A master's batch is done (batch.ts): a sibling queued after it looks again. */
  batchClosed(_masterId: string): void {
    if (!this.closed) this.scheduler.schedule()
  }

  /** The batch closed with nothing coming (batch.ts review): a master left
   *  watching, with no report on its way, idles. One whose own tasks still
   *  run in its harness watches those: an idle here put the harness down
   *  with them, and the driver settles the row when the last one ends. */
  masterIdle(sessionId: string): void {
    if (this.closed) return
    if (this.store.getSession(sessionId)?.status !== 'watching') return
    if (this.reportsDue(sessionId) || this.draining.has(sessionId)) return
    if (this.watching.get(sessionId)?.length) return
    this.append(sessionId, { type: 'status', status: 'idle' })
  }

  /** A person's message into a live turn (running or starting, not
   *  paused): the user row with a fresh steerId, the text whispered as a
   *  steer (wrapSteer: the model answers it in a line first), the waiters
   *  told (a wait_for_agent in flight returns on it), and the steer stamped
   *  where it stands (CLAUDE.md "A message to a live thread goes straight
   *  in"): sent once the harness has it, received when the driver says the
   *  model read it. False when the thread is not mid-turn, so the caller
   *  queues as usual. A handle whose harness is gone is dropped and a fresh
   *  one takes the text as a turn of its own (the user row is already
   *  there); a harness that refuses it mid-turn, or any other failure to
   *  hand it over, front-queues it, so it sends next. */
  private steerLive(sessionId: string, text: string, by: UserTextBy = APP_WROTE, ask = false, forward = false, order = false, orderId?: string): Promise<SteerOutcome> | null {
    const status = this.store.getSession(sessionId)?.status
    if (status !== 'running' && status !== 'starting') return null
    const handle = this.handles.get(sessionId)
    if (!handle || this.isTreePaused(sessionId)) return null
    const steerId = randomUUID()
    // A board order carries its admission halt check to the driver's dispatch, and to a replacement's: his Stop or
    // Pause since ends it on its own row (`SendOpts.still`).
    const haltsAt = this.haltsOf(sessionId)
    const still = order ? (): boolean => !this.closed && this.haltsOf(sessionId) === haltsAt && !this.isTreePaused(sessionId) : undefined
    if (turnByOf(by) === 'person') {
      this.turnBy.set(sessionId, 'person')
      this.readThrough.delete(sessionId)
      // An Ask is a question of his own, and a board order is never an answer: neither settles one of the thread's
      // (pointAtSteer, pointOpenCards).
      if (!ask && !order) this.hisSteers.add(steerId)
    }
    if (!ask) this.askTurns.delete(sessionId)
    this.append(sessionId, { type: 'user-text', text, steerId, ...(ask ? { ask: true } : {}), by, ...(forward ? { forward: true } : {}), ...(order ? { order: true, ...(orderId ? { orderId } : {}) } : {}) })
    const marks = { ...(ask ? { ask: true } : {}), ...(forward ? { forward: true } : {}), ...(order ? { order: true, ...(orderId ? { orderId } : {}) } : {}) }
    this.steerWords.set(steerId, { sessionId, text, by, ...marks })
    const again: QueuedSendOpts = { echoed: { first: false }, steerId, by, ...marks }
    const turn = this.steerEra.get(sessionId)
    // A thread's own words into the turn (its master's, its parent's) say whose they are, as a send's do.
    const reader = this.row(sessionId)
    const from = reader ? this.wordFrom(reader, by) : null
    // This steer until its harness answers it: the watchdog may claim it (recoverSilence), and then only it recovers it.
    const flight: InFlightSend = { claimed: false }
    const deliver = async (): Promise<void> => {
      if (handle.alive?.() === false) throw new Error('harness gone')
      this.lastActivity.set(sessionId, Date.now())
      let inTurn = true
      // Its outcome is reported (steerOutcome): a fallback that opens a turn of its own answers only once it was taken.
      const payload = from ? wrapThreadWord(text, from, true) : wrapSteer(text, ask)
      // When this steer opens the turn (no turn was open), the timer it arms keeps it: a silence sends it again.
      flight.record = { kind: 'message', text: payload, retried: false, steerId, ...(forward ? { forward: true } : {}), by, ...(order ? { order: true } : {}) }
      this.inFlightOf(sessionId).add(flight)
      try {
        await handle.send(payload, undefined, { steerId, notInTurn: () => (inTurn = false), receipt: true, ...(forward ? { literal: true } : {}), ...(order ? { order: true } : {}), ...(still ? { still } : {}), retry: flight.record })
      } finally {
        this.inFlightDone(sessionId, flight)
      }
      if (this.closed || flight.claimed) return
      // In the turn it was sent into, and that turn still the open one: else it is some later turn's own message, read
      // at that turn's first output, and no question is its to settle.
      inTurn = inTurn && this.steerEra.get(sessionId) === turn && !this.isTreePaused(sessionId)
      this.stampSteer(sessionId, steerId, 'sent', { fallback: !handle.confirmsSteers || !inTurn, carried: !!handle.carriesSteers && inTurn })
      // The harness holds the steer: the call it waits behind moves aside (after the hand-over, so the
      // steer is there when the moved call's result sends the harness back to the model).
      const taken = this.steersTaken.get(handle) ?? new Set<string>()
      this.steersTaken.set(handle, taken.add(steerId))
      this.armSteerMove(sessionId)
      // A question that came while the message was on its way would hold it unread.
      if (inTurn && this.hisSteers.has(steerId)) this.pointOpenCards(sessionId, steerId)
    }
    // Where it went, for a caller that says so (deliver.ts): into the turn, a turn of its own, back to the queue
    // (a harness that takes no words mid-turn), or nowhere.
    const outcome = deliver()
      .then((): SteerOutcome => 'steered')
      .catch(async (err: unknown): Promise<SteerOutcome> => {
        if (this.closed) return 'failed'
        // The watchdog took it over before closing the harness: its retry is queued, or, for an order, it is not delivered.
        if (flight.claimed) return order ? 'failed' : 'queued'
        // An order the harness may have taken (a lost reply, a closed connection) leaves the steer path only on a definite
        // refusal: it keeps the receipt it has, received where the harness said so, and is never handed over again.
        if (order && err instanceof SteerUncertain) {
          this.stampUncertain(sessionId, steerId)
          return 'steered'
        }
        // His Stop or Pause came first: the order ends on its own row, never put back.
        if (err instanceof SendStoodDown) {
          this.stampSteer(sessionId, steerId, 'failed', { reason: 'the thread was stopped before its harness took the message' })
          return 'failed'
        }
        const message = err instanceof Error ? err.message : String(err)
        if (message.includes('harness gone')) {
          // The process behind the turn is gone: a fresh harness takes the
          // message as a turn of its own (resume keeps the conversation).
          await this.dropHandle(sessionId)
          // It asks the harness's receipt as the first try did: a replacement that takes turn/start and refuses it is
          // no delivery (the outcome is reported, steerOutcome).
          return await this.send(sessionId, text, { ...again, receipt: true, ...(order ? { haltsAt } : {}) })
        }
        // An order whose halt check has failed ends on its row, whatever error it met: never put back.
        if (still && !still()) {
          this.stampSteer(sessionId, steerId, 'failed', { reason: 'the thread was stopped before its harness took the message' })
          return 'failed'
        }
        this.queueAdd(sessionId, text, again, true)
        this.stampSteer(sessionId, steerId, 'queued')
        return 'queued'
      })
      .catch((err: unknown): SteerOutcome => {
        if (this.closed) return 'failed'
        this.stampSteer(sessionId, steerId, 'failed', { reason: err instanceof Error ? err.message : String(err) })
        return 'failed'
      })
    this.resolveSteerWaiters(sessionId, text, ask, from, order)
    return outcome
  }

  /** Where a message queueAdd steered into the live turn went, by the id its answer gave (taken once, at once). */
  steerOutcome(itemId: string): Promise<SteerOutcome> | undefined {
    const outcome = this.steerOutcomes.get(itemId)
    this.steerOutcomes.delete(itemId)
    return outcome
  }

  /** Send the thread's running foreground calls to the background (steerMove.ts): each shell command
   *  or subagent open for `floorMs` or more returns at once, runs to its end behind the turn and wakes
   *  the model with its result, as a run_in_background one does. For a steer (armSteerMove), and for
   *  Stop with a steer pending (floor 0, `again` to ask for a call a steer already asked about). The
   *  process guard is told before the harness. Answers the calls moved, none on a harness with no
   *  such call (codex and the rest); never throws. */
  async backgroundRunning(sessionId: string, opts: { floorMs?: number; again?: boolean } = {}): Promise<string[]> {
    const handle = this.handles.get(sessionId)
    if (!handle?.backgroundCall || this.closed) return []
    const moved: string[] = []
    for (const callId of this.callsInFlight.take(sessionId, Date.now(), opts.floorMs ?? STEER_MOVE_FLOOR_MS, opts.again)) {
      // One request a call at a time: a second caller (Stop, as the timer's ask is out) waits on the first's answer.
      let ask = this.movingCalls.get(callId)
      if (!ask) {
        ask = this.moveCall(sessionId, handle.backgroundCall, callId).finally(() => this.movingCalls.delete(callId))
        this.movingCalls.set(callId, ask)
      }
      if (await ask) moved.push(callId)
    }
    return moved
  }

  /** One call to the background: the guard told first, the harness asked, the guard told its answer. */
  private async moveCall(sessionId: string, backgroundCall: (callId: string) => Promise<boolean>, callId: string): Promise<boolean> {
    this.callSpare?.spare(callId)
    let ok = false
    try {
      ok = await backgroundCall(callId)
    } catch (err) {
      console.warn(`[steer] moving ${callId} of ${sessionId} to the background failed: ${err instanceof Error ? err.message : String(err)}`)
    }
    this.callSpare?.settled(sessionId, callId, ok)
    return ok
  }

  /** Commands that only wait, whose background task ended: each call returns, saying what ended, once it is due. */
  private endWaits(sessionId: string, due: DueWait[]): void {
    if (!due.length || !this.handles.get(sessionId)?.endWait) return
    for (const wait of due) {
      const timer = setTimeout(() => void this.endWait(sessionId, wait), Math.max(0, wait.at - Date.now()))
      timer.unref?.()
    }
  }

  private async endWait(sessionId: string, wait: DueWait): Promise<void> {
    const handle = this.handles.get(sessionId)
    // A paused turn, or one that waits on him, is left as it is.
    if (this.closed || !handle?.endWait || this.store.getSession(sessionId)?.status !== 'running' || this.isTreePaused(sessionId)) return
    if (!this.waitEnds.take(sessionId, wait.callId)) return
    // An agent's file is its transcript: the harness hands its answer over itself.
    const tail = wait.task.kind === 'agent' || wait.task.kind === 'workflow' ? '' : await (this.taskTail?.(sessionId, wait.task) ?? Promise.resolve('')).catch(() => '')
    await handle.endWait(wait.callId, waitEndedNote(wait, tail)).catch((err: unknown) => {
      console.warn(`[wait] ending ${wait.callId} of ${sessionId} failed: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  /** While a steer sits unread in the thread's turn, the calls it waits behind move to the
   *  background: one past the floor now, a younger one when it gets there, and one the model starts
   *  before it reads the steer (the CLI reads its input only between calls). Each call is asked once. */
  private armSteerMove(sessionId: string, statusNow?: SessionMeta['status']): void {
    this.disarmSteerMove(sessionId)
    const handle = this.handles.get(sessionId)
    if (this.closed || !handle?.backgroundCall || !this.steerUnreadBy(sessionId, handle)) return
    // Pause writes its status past `append`: a paused turn moves nothing.
    const status = statusNow ?? this.store.getSession(sessionId)?.status
    if ((status !== 'running' && status !== 'starting') || this.isTreePaused(sessionId)) return
    const wait = this.callsInFlight.nextDue(sessionId, Date.now())
    if (wait === null) return
    if (wait > 0) {
      const next = setTimeout(() => {
        this.steerMoveTimers.delete(sessionId)
        this.armSteerMove(sessionId)
      }, wait)
      next.unref?.()
      this.steerMoveTimers.set(sessionId, next)
      return
    }
    void this.backgroundRunning(sessionId).then(() => this.armSteerMove(sessionId))
  }

  /** A steer this harness took that the model has not read, its turn still open (steerUnread, for one harness). */
  private steerUnreadBy(sessionId: string, handle: DriverHandle): boolean {
    const taken = this.steersTaken.get(handle)
    if (!taken) return false
    const byId = this.steers.get(sessionId)
    for (const steerId of taken) {
      const s = byId?.get(steerId)
      if (s?.state === 'sent' && !s.fallback) return true
      taken.delete(steerId)
    }
    return false
  }

  private disarmSteerMove(sessionId: string): void {
    const timer = this.steerMoveTimers.get(sessionId)
    if (timer) clearTimeout(timer)
    this.steerMoveTimers.delete(sessionId)
  }

  /** A steer's `steer` row, once per change: received is final (a driver's
   *  stamp and the fallback never both land, nor a sent after it). */
  private stampSteer(
    sessionId: string,
    steerId: string,
    state: SteerState,
    opts: { how?: 'in-turn' | 'next-turn'; reason?: string; fallback?: boolean; carried?: boolean; uncertain?: boolean } = {}
  ): void {
    let byId = this.steers.get(sessionId)
    if (!byId) this.steers.set(sessionId, (byId = new Map()))
    const prev = byId.get(steerId)
    if (prev?.state === 'received') return
    if (prev?.state === state && state !== 'failed') return
    if (state === 'received' || state === 'failed') this.hisSteers.delete(steerId)
    byId.set(steerId, { state, fallback: opts.fallback ?? false, ...(opts.carried ? { carried: true } : {}), ...(opts.uncertain ? { uncertain: true } : {}) })
    const words = this.steerWords.get(steerId)
    if (words && state === 'received') words.seenAt = this.outputs.get(sessionId) ?? 0
    this.append(sessionId, {
      type: 'steer',
      steerId,
      state,
      ...(opts.how ? { how: opts.how } : {}),
      ...(opts.reason ? { reason: opts.reason } : {})
    })
    // The row's words follow the steer (statusWordsOf: "…, then your
    // message" while it is unread), so the stamp pushes the meta.
    const meta = this.row(sessionId)
    if (meta && isWorking(meta.status)) this.notifyMeta(meta)
  }

  /** The first output of a turn: a steer whose driver does not confirm,
   *  or one still at sent when the turn it went into settled, was read. */
  private steerFallback(sessionId: string): void {
    const byId = this.steers.get(sessionId)
    if (!byId) return
    for (const [steerId, s] of byId) {
      // One a Stop's receipt is still due for waits on it, whatever turn speaks first.
      if (s.state === 'sent' && s.fallback && !this.receiptSteers.has(steerId)) this.stampSteer(sessionId, steerId, 'received', { how: 'next-turn' })
    }
  }

  /** The harness is put down with steers it took and never confirmed read, a Stop's receipt for them due or not: that
   *  delivery is gone, and whether the model read it is not known, so it is said not delivered, never sent again
   *  (only a steer the harness said it cancelled goes again, answerAfterStop). A receipt that lands after finds it
   *  settled. One still on its way (no stamp) is its send's own to retry. */
  private steersLost(sessionId: string): void {
    const taken = this.steers.get(sessionId)
    for (const s of this.heldSteers(sessionId)) {
      // A steer sent again after a Stop is a new attempt: its harness going ends that one too (`replayed` only stops a
      // second replay).
      if (taken?.get(s.id)?.state === 'sent') this.stampSteer(sessionId, s.id, 'failed', { reason: 'the harness stopped before it read this' })
    }
  }

  /** After a restart: a steer whose last stamp is Sent or Queued lived in the old process (the harness's input, the
   *  host's memory) and was never read. Each is said not delivered, so no bubble waits at Sent for ever and
   *  no later turn marks it read. The threads looked at are those touched in the last two days, their whole logs. */
  settleSteersAtBoot(now = Date.now()): number {
    let settled = 0
    const recent = this.everyRow().filter((s) => !s.archived && now - s.updatedAt <= 2 * 86_400_000)
    // However far back in its log: a steer still unread may sit any number of rows back.
    const open = this.store.openSteers(recent.map((s) => s.id))
    for (const s of recent) {
      const left = open.get(s.id)
      if (!left) continue
      // An order the restored queue or the owed start still holds keeps its Queued: it goes, and its row moves on then.
      const owedOpts = this.store.owedStart(s.id)?.input.opts as { steerId?: string; receiptId?: string } | undefined
      const owned = new Set([...(this.queues.get(s.id) ?? []).flatMap((q) => [q.steerId, q.receiptId]), owedOpts?.steerId, owedOpts?.receiptId].filter(Boolean))
      for (const steerId of left) {
        if (owned.has(steerId)) continue
        this.stampSteer(s.id, steerId, 'failed', { reason: 'Docket restarted before the thread read this' })
        settled++
      }
    }
    return settled
  }

  /** A turn settled: any steer it still holds at sent waits for the next turn's first output. */
  private steersSettled(sessionId: string): void {
    for (const [id, s] of this.steers.get(sessionId) ?? []) {
      // A harness that carries an unread steer to its next turn says when the model reads it there: only that receipt
      // says Received, never another turn's first output.
      // An order whose handoff is uncertain is received only by its own echo, never by a later turn's output.
      if (s.state === 'sent' && !this.receiptSteers.has(id) && !s.carried && !s.uncertain) s.fallback = true
      else if (s.state === 'received') this.steerWords.delete(id)
    }
  }

  /** A compaction finished: four inside ten minutes on a running turn is a
   *  window that refills on every request (contextThrash.ts). The guard ends
   *  the turn through the handle's interrupt, never as the person's Stop:
   *  the settle writes `context thrash: …` and the row fails as
   *  `context_thrash`, so a master reads the cause, not a transient. */
  private noteCompaction(sessionId: string): void {
    const now = Date.now()
    const times = recentCompactions([...(this.compactionTimes.get(sessionId) ?? []), now], now)
    this.compactionTimes.set(sessionId, times)
    if (!isThrashing(times, now) || this.thrashing.has(sessionId)) return
    if (this.store.getSession(sessionId)?.status !== 'running') return
    const row = contextThrashRow(times.length, times[times.length - 1] - times[0], this.firstContexts.get(sessionId))
    console.warn(`[thrash] ${sessionId}: ${row}`)
    this.thrashing.set(sessionId, row)
    this.compactionTimes.delete(sessionId)
    // After this event's own append: the handle's settle comes back through append.
    queueMicrotask(() => {
      if (!this.thrashing.has(sessionId)) return
      const handle = this.handles.get(sessionId)
      if (handle) handle.interrupt()
      else this.append(sessionId, { type: 'status', status: 'idle' })
    })
  }

  /** The first-output watchdog settled the turn with nothing back. The timer owns its record: what goes to the front
   *  of the queue, once, is the input the send that armed it handed the harness, as it was prepared (`SilenceRetry`,
   *  read from the driver while it tells the silence, `DriverHandle.watched`), so the idle that follows sends it into a
   *  fresh harness as it was; a second silence on it leaves the row errored (harness_crashed). A turn whose send carried
   *  no record (a wake with a child's report) sends nothing again. */
  private recoverSilence(sessionId: string): void {
    const record = this.handles.get(sessionId)?.watched?.() as SilenceRetry | undefined
    if (!record) return
    // The send that handed this record, if its harness has not answered it yet: the watchdog's outcome is its outcome
    // now, and the close that follows rejects it.
    for (const flight of this.inFlight.get(sessionId) ?? []) if (flight.record === record) flight.claimed = true
    // The reports the input carried are claimed again: a retry that is delivered sends them, anything else owes them.
    const reports = record.reports ?? []
    this.reclaimReports(sessionId, reports)
    // The host never sends a board order again (the board offers the press), and a second silence ends a message.
    if (record.order || record.retried) {
      if (record.retried) this.silenceFailed.add(sessionId)
      if (record.steerId)
        this.stampSteer(sessionId, record.steerId, 'failed', { reason: record.retried ? 'the harness never answered it, twice' : 'the harness never answered it' })
      this.parkReports(sessionId, reports)
      return
    }
    // His bubble waits for the retry, before the silent harness is put down: queued, then read on the fresh one.
    if (record.steerId) this.stampSteer(sessionId, record.steerId, 'queued')
    if (reports.length) this.retryReports.set(sessionId, reports)
    // As it was handed (`prepared`): its news, its stamp and its wrap in it. A message of his keeps its author and its
    // forward mark (data, never a command); a host continuation is the app's words.
    this.queueAdd(sessionId, record.text, {
      prepared: true,
      ...(record.attachments?.length ? { attachments: record.attachments } : {}),
      ...(record.ask ? { ask: true } : {}),
      ...(record.forward ? { forward: true } : {}),
      ...(record.by ? { by: record.by } : {}),
      ...(record.kind === 'host' ? { passing: true as const } : {}),
      ...(record.steerId ? { steerId: record.steerId } : {}),
      // His Stop or Pause from here ends it, wherever it is (sendTurn's retryStill).
      haltsAt: this.haltsOf(sessionId),
      echoed: { first: false },
      silenceRetry: true
    }, true)
  }

  /** The sends of this thread its harness has not answered yet (inFlight). */
  private inFlightOf(sessionId: string): Set<InFlightSend> {
    const set = this.inFlight.get(sessionId) ?? new Set<InFlightSend>()
    this.inFlight.set(sessionId, set)
    return set
  }

  private inFlightDone(sessionId: string, flight: InFlightSend): void {
    const set = this.inFlight.get(sessionId)
    if (!set?.delete(flight) || set.size) return
    this.inFlight.delete(sessionId)
  }

  /** The reports a queued watchdog retry carries, taken once by the send of it. */
  private takeRetryReports(sessionId: string): AgentReport[] {
    const reports = this.retryReports.get(sessionId) ?? []
    this.retryReports.delete(sessionId)
    return reports
  }

  /** Reports a delivered send took off the disk, claimed again: the watchdog's retry of that send owes them. */
  private reclaimReports(sessionId: string, items: readonly AgentReport[]): void {
    const claimed = this.claimedReports.get(sessionId) ?? []
    const back = items.filter((item) => !claimed.includes(item))
    if (!back.length) return
    this.claimedReports.set(sessionId, [...claimed, ...back])
    this.saveParked(sessionId)
  }

  /** The harness that went silent is put down as it tells the silence, before its settle releases the retry: the retry
   *  boots a fresh one, which waits for the old process to finish closing (`retiring`, handleFor). Its record was read
   *  first (recoverSilence). */
  private retireSilent(sessionId: string): void {
    if (!this.handles.has(sessionId)) return
    // The host never sends an order again: one still on its way to this harness (a steer whose reply is pending) is not
    // delivered, and nothing recovers it. A refusal the harness already gave keeps its own path.
    for (const flight of this.inFlight.get(sessionId) ?? []) {
      const record = flight.record
      if (flight.claimed || !record?.order) continue
      flight.claimed = true
      if (record.steerId) this.stampSteer(sessionId, record.steerId, 'failed', { reason: 'the harness never answered it' })
      const reports = record.reports ?? []
      this.reclaimReports(sessionId, reports)
      this.parkReports(sessionId, reports)
    }
    const teardown = this.dropHandle(sessionId, { replacing: true })
    this.retiring.set(sessionId, teardown)
    void teardown.finally(() => {
      if (this.retiring.get(sessionId) === teardown) this.retiring.delete(sessionId)
    })
  }


  /** True when the row's current activity would actually render the provider-wait line (decorate). */
  private showsProviderWait(sessionId: string): boolean {
    const act = this.activities.get(sessionId)?.text
    return !act || act === 'Thinking' || act === WAITING_PROVIDER_LINE
  }

  /** The gateway's word on a request of this thread: `since` when one went
   *  out, null when it ended (answered, failed, cut). An open request past
   *  PROVIDER_WAIT_MS reads "Waiting for the provider · 25 s" on the row
   *  while nothing finer is known (decorate); a ticker re-pushes such rows
   *  every 5 s so the seconds move. */
  providerRequest(sessionId: string, id: number, since: number | null): void {
    if (this.closed) return
    const now = Date.now()
    const hadLine = this.providerWaitLine(sessionId, now) !== null
    let open = this.providerOpen.get(sessionId)
    if (since !== null) {
      if (!open) this.providerOpen.set(sessionId, (open = new Map()))
      open.set(id, since)
    } else if (open) {
      open.delete(id)
      if (open.size === 0) this.providerOpen.delete(sessionId)
    }
    const hasLine = this.providerWaitLine(sessionId, now) !== null
    if (hadLine || hasLine) {
      const meta = this.row(sessionId)
      if (meta && isWorking(meta.status) && this.showsProviderWait(sessionId)) this.notifyMeta(meta)
    }
    if (this.providerOpen.size > 0 && !this.providerTicker) {
      this.providerTicker = setInterval(() => {
        const tickNow = Date.now()
        for (const [sid, requests] of this.providerOpen) {
          if (!this.showsProviderWait(sid)) continue
          let overdue = false
          for (const t of requests.values()) {
            if (tickNow - t >= PROVIDER_WAIT_MS) {
              overdue = true
              break
            }
          }
          if (!overdue) continue
          const row = this.row(sid)
          if (row && isWorking(row.status)) this.notifyMeta(row)
        }
        if (this.providerOpen.size === 0 && this.providerTicker) {
          clearInterval(this.providerTicker)
          this.providerTicker = null
        }
      }, PROVIDER_TICK_MS)
      this.providerTicker.unref?.()
    }
  }

  /** The gateway cut a Codex turn's send that had no answer in `ms`; Codex sends it again by itself, up to 30 times. The
   *  row says so until an answer comes or the turn ends. At the second in a row the transcript has one line a turn, and
   *  the thread's master hears of it (a host line, which starts no turn). */
  noAnswer(sessionId: string, ms: number): void {
    const row = this.row(sessionId)
    if (this.closed || !row || !isWorking(row.status)) return
    const s = this.unanswered.get(sessionId) ?? { cuts: 0, ms, told: false }
    s.cuts++
    s.ms = ms
    this.unanswered.set(sessionId, s)
    if (s.cuts === 2 && !s.told) {
      s.told = true
      this.append(sessionId, { type: 'notice', kind: 'harness', message: twoSendsWords(ms) })
      if (row.masterId && row.masterId !== sessionId && this.store.getSession(row.masterId)) {
        s.master = { id: row.masterId, line: `"${plainWords(row.title)}" (${sessionId}) had no answer from the provider to two sends in a row. It keeps trying by itself.` }
        this.whisper(s.master.id, s.master.line, () => !!this.unanswered.get(sessionId)?.cuts)
      }
    }
    if (this.showsProviderWait(sessionId)) this.notifyMeta(row)
  }

  /** The provider answered a call of this thread: the row is back to its own words, and a line its master has not read goes. */
  providerAnswered(sessionId: string): void {
    const s = this.unanswered.get(sessionId)
    if (!s?.cuts) return
    s.cuts = 0
    if (s.master) this.dropNotices(s.master.id, (t) => t === s.master?.line)
    const row = this.row(sessionId)
    if (row && isWorking(row.status) && this.showsProviderWait(sessionId)) this.notifyMeta(row)
  }

  /** A watching master's real reason, from its batch: a blocked child
   *  (line "Blocked: <title> errored", detail "Blocked, <title> errored"), a
   *  step running ("Gate running", `since` its start: the reader words the time in its own zone, never the host), else
   *  null (watchLine's words). Never re-entered: the batch's state reads the children's rows, never the master's. */
  private batchReason(session: SessionMeta): { line: string; detail: string; since?: number } | null {
    if (!session.isMaster || session.parentId || this.decoratingBatch.has(session.id)) return null
    const engine = batches()
    if (!engine) return null
    this.decoratingBatch.add(session.id)
    try {
      // The block and the running step alone (batch.ts `reasonOf`): `get` lists the batch, which decorates every
      // thread of it, and this runs on each decoration of a watching master.
      const state = engine.reasonOf(session.id)
      if (state.blocked) {
        // A far child's id is `<env>:<session>`: its member row has the title.
        const who = state.who ?? this.store.getSession(state.blocked.sessionId)?.title
        return { line: blockedWords(state.blocked, who), detail: blockedDetail(state.blocked, who) }
      }
      const running = state.running
      if (running) {
        const line = `${running.name} running`
        return { line, detail: line, ...(running.startedAt ? { since: running.startedAt } : {}) }
      }
      return null
    } catch {
      return null
    } finally {
      this.decoratingBatch.delete(session.id)
    }
  }
  private readonly decoratingBatch = new Set<string>()

  /** The provider-wait line for a running row: a send cut without an answer, else the oldest open request past the threshold, else null. */
  private providerWaitLine(sessionId: string, now = Date.now()): string | null {
    const silent = this.unanswered.get(sessionId)
    if (silent?.cuts) return noAnswerWords(silent.ms)
    const open = this.providerOpen.get(sessionId)
    if (!open?.size) return null
    const oldest = Math.min(...open.values())
    const waited = now - oldest
    return waited >= PROVIDER_WAIT_MS ? providerWaitWords(Math.round(waited / 1000)) : null
  }

  /** The person spoke into the thread's turn: every wait_for_agent in
   *  flight there returns with the message (nextSteer). */
  private resolveSteerWaiters(sessionId: string, text: string, ask = false, from?: WordFrom | null, order = false): void {
    const waiters = this.steerWaiters.get(sessionId)
    if (!waiters) return
    this.steerWaiters.delete(sessionId)
    // A board order's words have one route, the driver's handoff: the wait ends as a wake, carrying none of them.
    for (const w of waiters) w({ text: order ? '' : text, ask, ...(order ? { order: true } : {}), ...(from ? { from: from.kind, ...(from.title ? { fromTitle: from.title } : {}) } : {}) })
  }

  /** Whose word a thread's message to `meta` is (threadWord.ts): its batch's master's, the thread's that started it
   *  (a subagent's parent; a thread on another host, which that host's `own` let through), a thread's of the
   *  batch `meta` runs, or another thread's (a linked workspace's), which is never wrapped as his. Null for the person and the app. */
  private wordFrom(meta: SessionMeta, by: UserTextBy | undefined): WordFrom | null {
    if (by?.kind !== 'thread') return null
    const title = this.row(by.sessionId)?.title
    // A master's word only while the writer is one: its role as it wrote (its host's word from another host, which must
    // say so: a host too old to say is no evidence; its row here), checked against the reader's own relation. A former
    // master's message is its starter's.
    const isMaster = by.environmentId ? by.master === true : this.row(by.sessionId)?.isMaster !== false
    if (!meta.parentId && meta.masterId === by.sessionId && isMaster) return { kind: 'master', ...(title ? { title } : {}) }
    // A thread of this master's own batch, writing to it (orchestration.ts `ownMaster`), whoever started whom.
    const writer = by.environmentId ? null : this.row(by.sessionId)
    if (meta.isMaster && writer && !writer.parentId && writer.masterId === meta.id) return { kind: 'batch', ...(title ? { title } : {}) }
    if (meta.parentId === by.sessionId || meta.startedBy === by.sessionId || by.environmentId) return { kind: 'starter', ...(title ? { title } : {}) }
    return { kind: 'thread', ...(title ? { title } : {}) }
  }

  /** A wait_for_agent of `parentId` holds (on) or releases (off) these
   *  agent ids: the meta's `awaiting`, so a queued message can say it waits
   *  for the wait (orchestration.ts holdAwaited). */
  setAwaiting(parentId: string, ids: string[], on: boolean): void {
    let set = this.awaiting.get(parentId)
    if (on) {
      if (!set) this.awaiting.set(parentId, (set = new Map()))
      for (const id of ids) set.set(id, (set.get(id) ?? 0) + 1)
    } else if (set) {
      for (const id of ids) {
        const n = (set.get(id) ?? 1) - 1
        if (n <= 0) set.delete(id)
        else set.set(id, n)
      }
      if (set.size === 0) this.awaiting.delete(parentId)
    }
    // One age for one wait: a wait_for_agent that timed out and is called again within a minute is the same wait.
    const now = Date.now()
    const kept = this.awaitSince.get(parentId)
    if (this.awaiting.has(parentId)) {
      if (!kept || (kept.endedAt !== null && now - kept.endedAt > 60_000)) this.awaitSince.set(parentId, { since: now, endedAt: null })
      else kept.endedAt = null
    } else if (kept && kept.endedAt === null) kept.endedAt = now
    // The line pushed now says the count as it stands: later pushes go when it moves from here.
    this.queuedMoved(parentId)
    const meta = this.row(parentId)
    if (meta) this.notifyMeta(meta)
  }

  /** A harness's word on a running call (DriverCtx.observeRun): the task it started for it. A piece of live output
   *  goes to the host's keep (`runOutput`), which the registry does not hold. */
  private observeRun(sessionId: string, signal: RunSignal): void {
    if ('taskId' in signal) {
      let calls = this.callTasks.get(sessionId)
      if (!calls) this.callTasks.set(sessionId, (calls = new Map()))
      calls.set(signal.callId, signal.taskId)
      this.callTasksSeen = true
      if (calls.size > 64) calls.delete(calls.keys().next().value as string)
      // The harness started the call's process: a command held for his approval runs from now.
      if (this.runsInFlight.started(sessionId, signal.callId, Date.now())) this.runsMoved?.()
    } else this.runOutput?.(sessionId, signal.callId, signal.output)
  }

  /** A piece of a running call's live output, for the host's keep; set by the host (runOutput.ts). */
  runOutput: ((sessionId: string, callId: string, text: string) => void) | null = null

  /** A thread left this host: nothing of what it ran is kept. */
  private forgetRuns(sessionId: string): void {
    this.runsInFlight.forget(sessionId)
    this.endedRuns.forget(sessionId)
    this.waitEnds.forget(sessionId)
    this.callTasks.delete(sessionId)
    this.landings.delete(sessionId)
    this.awaitSince.delete(sessionId)
    this.runRows.delete(sessionId)
  }

  /** The task a harness started for a call of the thread, when it said so. */
  taskOfCall(sessionId: string, callId: string): string | null {
    return this.callTasks.get(sessionId)?.get(callId) ?? null
  }

  /** Whether the thread's harness says which task it started for a call (claude): only then is a call with none "not started". */
  namesCallTasks(sessionId: string): boolean {
    return this.callTasksSeen && this.row(sessionId)?.provider === 'claude'
  }

  /** A claude harness on this host has named a task for a call: its CLI does, so a call with none has not started. */
  private callTasksSeen = false

  /** Every item a thread runs right now, of every thread: its background tasks and its open turn's commands,
   *  the commands from their first second (runWatch.ts looks at their files before they are rows). */
  liveRuns(): (BackgroundTask & { sessionId: string })[] {
    const now = Date.now()
    const out: (BackgroundTask & { sessionId: string })[] = []
    for (const [sessionId, tasks] of this.watching) for (const t of tasks) out.push({ ...t, sessionId })
    for (const sessionId of this.runsInFlight.threads()) {
      const listed = new Set((this.watching.get(sessionId) ?? []).map((t) => t.callId))
      for (const t of this.runsInFlight.items(sessionId, now, 0)) if (!listed.has(t.callId)) out.push({ ...t, sessionId })
    }
    return out
  }

  /** What rides the run watch's clock besides files: a command that crossed its floor is a row now, an ended task's
   *  keep ran out. The threads to say again, and whether the clock is still needed. */
  runTick(now: number): { changed: string[]; more: boolean } {
    const changed = new Set<string>(this.endedRuns.expired(now))
    for (const sessionId of this.runsInFlight.threads()) {
      const rows = this.runsInFlight.items(sessionId, now).length
      if (rows !== (this.runRows.get(sessionId) ?? 0)) changed.add(sessionId)
      this.runRows.set(sessionId, rows)
    }
    for (const id of [...this.runRows.keys()]) if (!this.runsInFlight.threads().includes(id)) this.runRows.delete(id)
    for (const id of changed) this.endedRuns.list(id, now)
    return { changed: [...changed], more: this.runsInFlight.threads().length > 0 || this.endedRuns.threads().length > 0 }
  }

  /** How many of each thread's open commands were rows at the last tick. */
  private readonly runRows = new Map<string, number>()

  /** Says these threads' metas again: a fact of what they run changed (runWatch.ts). Unknown ids are skipped. */
  runsChanged(ids: Iterable<string>): void {
    for (const id of ids) {
      const meta = this.row(id)
      if (meta) this.notifyMeta(meta, 'runs')
    }
  }

  /** Where the thread's landing stands, in its line's words ("Landing, behind 2 in the queue"), until null, a settle
   *  or the thread's removal (mergeReview.ts says each stage). */
  setLanding(sessionId: string, line: string | null, since = Date.now()): void {
    const had = this.landings.get(sessionId)
    // Its end goes out even with no line held (a settle dropped it): the row's `landing` changes with it.
    if (line === null ? !this.landings.delete(sessionId) && !this.landingProbe : had?.line === line) return
    if (line !== null) this.landings.set(sessionId, { line, since: had ? had.since : since })
    const meta = this.row(sessionId)
    if (meta) this.notifyMeta(meta)
  }

  /** A tool call of the thread is held before it runs (a computer step waiting
   *  for the Mac or the clipboard): its line is the live row's status detail
   *  until null, a settle or the thread's removal. */
  setToolHold(sessionId: string, line: string | null, slot: ToolHoldSlot = 'computer'): void {
    const meta = this.row(sessionId)
    const holds = this.toolHolds.get(sessionId)
    // Each hold has its own slot: one ending clears its own line, never another's still live (a Work wait under a
    // computer step's, or over it). The row says the newest.
    if (line === null) {
      if (!holds?.delete(slot)) return
      if (!holds.size) this.toolHolds.delete(sessionId)
    } else {
      if (!meta || holds?.get(slot) === line) return
      const now = holds ?? new Map<ToolHoldSlot, string>()
      now.delete(slot)
      now.set(slot, line)
      this.toolHolds.set(sessionId, now)
    }
    if (meta) this.notifyMeta(meta)
  }

  /** The newest live tool hold's line of a thread, whatever its turn. */
  private toolHoldLine(sessionId: string): string | undefined {
    const holds = this.toolHolds.get(sessionId)
    return holds ? [...holds.values()].at(-1) : undefined
  }

  /** The thread's tool hold line while its turn is live (orchestration.ts: check_agent and list_agents say it), else null. */
  toolHoldOf(sessionId: string): string | null {
    const status = this.row(sessionId)?.status
    return status === 'running' || status === 'starting' ? (this.toolHoldLine(sessionId) ?? null) : null
  }

  /** The next steer into a thread's turn (orchestration.ts: a wait_for_agent
   *  there returns on it). `cancel` drops the waiter. */
  nextSteer(sessionId: string): { promise: Promise<SteerHeard>; cancel: () => void } {
    let resolve!: (steer: SteerHeard) => void
    const promise = new Promise<SteerHeard>((r) => (resolve = r))
    const set = this.steerWaiters.get(sessionId) ?? new Set()
    set.add(resolve)
    this.steerWaiters.set(sessionId, set)
    return {
      promise,
      cancel: () => {
        set.delete(resolve)
        if (set.size === 0 && this.steerWaiters.get(sessionId) === set) this.steerWaiters.delete(sessionId)
      }
    }
  }

  private holdNotice(sessionId: string, text: string): void {
    if (this.store.sisterOf(sessionId)) return
    const list = this.notices.get(sessionId) ?? []
    if (!list.includes(text)) list.push(text)
    this.notices.set(sessionId, list)
  }

  /** Held lines withdrawn (a pin notice its unpin cancels). */
  private dropNotices(sessionId: string, gone: (text: string) => boolean): void {
    const kept = (this.notices.get(sessionId) ?? []).filter((t) => !gone(t))
    if (kept.length) this.notices.set(sessionId, kept)
    else this.notices.delete(sessionId)
  }

  /** Whether merge_branch's landing of a thread still runs (mergeReview.ts `landing`; index.ts sets it): the row's `landing`. */
  private landingProbe: ((sessionId: string) => boolean) | null = null
  setLandingProbe(probe: ((sessionId: string) => boolean) | null): void {
    this.landingProbe = probe
  }

  /** Work's word, at a turn's start, that the thread's tools changed since its last turn (index.ts sets it). */
  private toolNotice: ((sessionId: string) => string | null) | null = null
  setToolNotice(notice: ((sessionId: string) => string | null) | null): void {
    this.toolNotice = notice
  }

  /** What a master has not yet read of its batch, as one block ahead of its next wake (batchTimeline.ts news; index.ts sets it). */
  private batchNews: ((sessionId: string) => { text: string; heard(): void } | null) | null = null
  setBatchNews(news: ((sessionId: string) => { text: string; heard(): void } | null) | null): void {
    this.batchNews = news
  }

  /** Work's word at a thread's first message: what needs him before the job (a sign-in it lacks); index.ts sets it. */
  private firstNotice: ((sessionId: string) => Promise<string | null>) | null = null
  setFirstNotice(notice: ((sessionId: string) => Promise<string | null>) | null): void {
    this.firstNotice = notice
  }
  /** The first message's notice, waited for `FIRST_NOTICE_MS` at most; null when there is none, it failed or it was late. */
  private async firstNoticeOf(sessionId: string): Promise<string | null> {
    if (!this.firstNotice) return null
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([this.firstNotice(sessionId), new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), FIRST_NOTICE_MS)))])
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /** A resume's own nudge (the boot's, the Pause's): a change of the master's rules still owed rides ahead of it, heard once it is delivered. */
  private async sendCarryingRules(handle: DriverHandle, sessionId: string, text: string, opts?: SendOpts): Promise<void> {
    const rules = this.masterRules.catchUp(sessionId)
    const payload = rules ? `${rules}\n\n${text}` : text
    // The turn this nudge opens (Continue after Pause, a resume) is watched for itself: a silence retries the nudge.
    const retry: SilenceRetry = { kind: 'host', text: payload, retried: false }
    try {
      await handle.send(payload, undefined, { ...opts, retry })
    } catch (error) {
      this.masterRules.untold(sessionId)
      throw error
    }
    this.masterRules.told(sessionId)
  }

  /** The held lines, once ('' when none), and `heard`: the send that carries them calls it once its harness took
   *  them, which marks a master's news read (batchTimeline.ts news); a send that fails never calls it. */
  private takeNotices(sessionId: string): { text: string; heard: () => void } {
    // A sister hears his question and her lead alone: no Away, no tools word, no rules, no news, no reminder.
    if (this.store.sisterOf(sessionId)) return { text: '', heard: () => {} }
    // A harness told another away state than the one in force hears the
    // current one first (an idle thread, a watching master's wake, a queued
    // thread's start); on and off again while it idled tells it nothing.
    const away = this.awayCatchUp(sessionId)
    // A thread whose tools changed since its last turn hears so once, before it answers from an old description.
    let tools: string | null = null
    try {
      tools = this.toolNotice?.(sessionId) ?? null
    } catch {
      tools = null
    }
    // A batch thread whose master's standing rules changed since it last heard them hears what changed, once (masterRules.ts).
    const rules = this.masterRules.catchUp(sessionId)
    // A top master whose playbook page moved since it last read it reads it again, once (playbook/pages.ts).
    const page = this.topMaster(sessionId) ? this.playbook.catchUp(this.store.getSession(sessionId)!) : null
    // A master reads what its threads said and did since its last wake, once (batchTimeline.ts news).
    let news: string | null = null
    let heard = (): void => page?.heard()
    try {
      const read = this.batchNews?.(sessionId) ?? null
      if (read) heard = () => (page?.heard(), read.heard())
      news = read?.text || null
    } catch {
      news = null
    }
    const list = this.notices.get(sessionId)
    if (list?.length) this.notices.delete(sessionId)
    return { text: [away, tools, rules, page?.text, news, ...(list ?? [])].filter(Boolean).join('\n\n'), heard }
  }

  /**
   * While the person is away, a question or an approval never becomes a
   * card: the host answers each question with its recommended option
   * (takenFor) and allows each approval (a driver's own card is
   * never a money act, which only computer/run.ts raises, through
   * requestApproval), one quiet away notice per question or approval, and
   * the turn goes on. A thread whose master told it to ask nothing
   * (asksNothing) has its questions answered the same way while he is
   * here. The request's own row, the `waiting`
   * the driver emits after it and its resolved row are dropped, so the
   * thread never reads Needs you and the notifier never fires. A thread in
   * Full access with Away off has its approvals that Away allows taken the
   * same way, with no notice (its tools run unasked anyway); its questions
   * and the cards Away denies still reach him. Returns whether the event
   * was taken here.
   */
  private interceptAway(sessionId: string, event: AgentEvent): boolean {
    // A driver's `running` while a card still asks him (it says so as one card resolves beside another, or as it
    // takes a message) leaves the thread waiting: the card's own answer is what moves it on.
    if (event.type === 'status' && event.status === 'running' && this.stillAsked(sessionId)) return true
    const deciding = this.deciding.get(sessionId)
    if (deciding?.size) {
      if (event.type === 'status' && event.status === 'waiting') return !this.askingThrough.delete(sessionId)
      if ((event.type === 'question-resolved' || event.type === 'approval-resolved') && deciding.has(event.requestId)) {
        deciding.delete(event.requestId)
        if (!deciding.size) {
          this.deciding.delete(sessionId)
          this.askingThrough.delete(sessionId)
        }
        return true
      }
    }
    if (event.type !== 'question-request' && event.type !== 'approval-request') return false
    if (event.type === 'question-request' && !this.isTreePaused(sessionId) && this.hisSteerUnread(sessionId)) {
      this.pointAtSteer(sessionId, event)
      return true
    }
    const decider = this.askDecider(sessionId, event.type === 'approval-request' ? (this.awayAllows(sessionId, event.toolName) ? 'allow' : 'deny') : undefined)
    // Full access answers first, with no row, an approval Away allows; Away answers every other request. Full access
    // answers approvals alone, and only those Away allows: a card Away denies still asks him, or Away denies it.
    // A question is answered for him only by Away, or by his own rule that the thread asks nothing.
    const unasked = event.type !== 'question-request' ? null : decider === 'away' ? AWAY_QUESTION_REPLY : this.asksNothing(sessionId) ? UNASKED_QUESTION_REPLY : null
    const taken = event.type === 'question-request' ? unasked !== null : decider === 'away' || (decider === 'full' && this.awayAllows(sessionId, event.toolName))
    if (!taken) {
      if (deciding?.size) this.askingThrough.add(sessionId)
      // A question under a master another host rules is a card first; that host's word now may answer it for him.
      if (event.type === 'question-request' && decider !== 'away') queueMicrotask(() => void this.askFarRuling(sessionId))
      return false
    }
    const marks = this.deciding.get(sessionId) ?? new Set<string>()
    marks.add(event.requestId)
    this.deciding.set(sessionId, marks)
    if (event.type === 'question-request') {
      const taken = takenFor(event.questions, unasked ?? AWAY_QUESTION_REPLY)
      // The rows say what was decided only once the driver has the answers: a card that opens after all was never decided.
      this.decideAway(sessionId, event, () => {
        if (!this.answerLive(sessionId, event.requestId, taken.replies)) return false
        for (const line of taken.lines) this.awayNotice(sessionId, 'question', line)
        return true
      })
    } else if (decider === 'full') {
      this.decideAway(sessionId, event, (handle) => handle?.approve?.(event.requestId, true) ?? false)
    } else {
      const allow = this.awayAllows(sessionId, event.toolName)
      this.awayNotice(sessionId, allow ? 'allowed' : 'approval', approvalLine(event.toolName, event.input, event.title))
      this.decideAway(sessionId, event, (handle) => handle?.approve?.(event.requestId, allow, allow ? undefined : AWAY_APPROVAL_REPLY) ?? false)
    }
    return true
  }

  /**
   * No thread can let Away or Full access approve a server change.
   */
  private awayAllows(sessionId: string, toolName: string): boolean {
    const meta = this.row(sessionId)
    return awayVerdict({ what: 'tool', tool: toolName }, meta && fencedSession(meta) ? 'work' : 'code') === 'allow'
  }

  /**
   * A question asked while a message he sent into the turn is still unread
   * (hisSteerUnread: the model wrote the question before it saw the message,
   * and the harness reads the message only once the question's call
   * returns). The card would hold the message for as long as nobody
   * answers, so the host answers it with a line saying the message follows.
   * The rows are written as a set a message answered, with no `waiting`
   * between: the thread never reads Needs you for a question the message
   * may have settled, and the model asks again if it still must. The
   * driver's word that the message was read ends it; a message that never
   * gets that word settles POINTERS_PER_STEER questions at most (one batch's)
   * and then takes its fallback, so no turn can ask and be pointed for ever.
   */
  private pointAtSteer(sessionId: string, event: Extract<AgentEvent, { type: 'question-request' }>): void {
    const marks = this.deciding.get(sessionId) ?? new Set<string>()
    marks.add(event.requestId)
    this.deciding.set(sessionId, marks)
    for (const [steerId, s] of this.steers.get(sessionId) ?? []) {
      if (s.state !== 'sent' || s.fallback || !this.hisSteers.has(steerId)) continue
      s.pointed = (s.pointed ?? 0) + 1
      if (s.pointed >= POINTERS_PER_STEER) s.fallback = true
    }
    const answers = event.questions.map(() => [MESSAGE_QUESTION_REPLY])
    this.decideAway(sessionId, event, () => {
      if (!this.answerLive(sessionId, event.requestId, answers)) return false
      this.append(sessionId, event)
      this.append(sessionId, { type: 'question-resolved', requestId: event.requestId, answers, via: 'message' })
      return true
    })
  }

  private bumpSteerEra(sessionId: string): void {
    this.steerEra.set(sessionId, (this.steerEra.get(sessionId) ?? 0) + 1)
  }

  /** A steer of his own in the thread's open turn that the model has not read (steerUnread, his alone: an agent's message settles no question of his). */
  private hisSteerUnread(sessionId: string): boolean {
    for (const [steerId, s] of this.steers.get(sessionId) ?? []) if (s.state === 'sent' && !s.fallback && this.hisSteers.has(steerId)) return true
    return false
  }

  /**
   * The open questions of these threads read again against their master's
   * ask setting as it stands now (a rule he changed to never, a question
   * under a master another host rules): each that the rule says to ask him
   * nothing is answered with its recommended option, as a card under never
   * would have been. Read at the answer, from the master's own host; one
   * that cannot be asked leaves the card his. Approvals keep their own path.
   */
  recheckAsks(sessionIds: readonly string[]): void {
    for (const sessionId of sessionIds) {
      // A thread Away answers for is its sweep's (answerWaitingCards), never answered twice.
      if (this.closed || this.row(sessionId)?.status !== 'waiting' || this.awayFor(sessionId) || !this.openQuestions(sessionId).length) continue
      if (this.asksNothing(sessionId)) this.settleUnasked(sessionId)
      else void this.askFarRuling(sessionId)
    }
  }

  /** Every waiting thread's open questions read again (recheckAsks): when a link comes up and once after a boot's
   *  resume, the moments a far master's host that could not be asked at the question may answer now. */
  recheckWaiting(): void {
    if (this.closed) return
    this.recheckAsks([...this.indexOf().byId.values()].filter((s) => s.status === 'waiting' && !s.archived).map((s) => s.id))
  }

  /** A question under a master on another host: that host is asked now (thread.askRule from the owner of `via`); never answers the open cards. */
  private async askFarRuling(sessionId: string): Promise<void> {
    if (this.closed) return
    const meta = this.get(sessionId)
    if (!meta || !(meta.masterId || meta.parentId)) return
    const ruling = this.masterRules.askRuling(meta)
    if (!('far' in ruling)) return
    const owner = this.store.getSetting(`${OWNER_PREFIX}${ruling.far.via}`)
    if (!owner) return
    const { via, ...args } = ruling.far
    // The read is for the questions open now and no others: a reply that comes after they closed, or after a later
    // read was answered, answers nothing (he changed the rule in between; the thread asked again). A question is
    // the one asked then, not a later one a new harness gave the same id.
    const asked = new Set(this.openQuestions(sessionId).map((req) => this.askOf(sessionId, req.requestId)))
    const read = ++this.farReads
    const reply = await askFarRule(owner, via, args)
    // Not answered (a call that timed out with the link still up, a host restarting): asked again while the
    // question is open, until that host answers. An answer that leaves the card his stands.
    if (!reply) return this.retryFarRuling(sessionId)
    let ask = reply.ask
    // That host does not hold the master: it says which, and who owns its thread. This host reads the master's row
    // itself when it holds it (a far root's subagent sent back here), the pin checked live; else asks that host,
    // whose silence is asked again as the first host's is.
    const further = ask === null ? reply.further : undefined
    if (further && this.store.getSession(further.masterId)) {
      const here = this.masterRules.askRuling({ id: sessionId, parentId: null, masterId: further.masterId, isMaster: false })
      ask = 'ask' in here ? here.ask : null
    } else if (further?.host && further.host !== owner) {
      const second = await askFarRule(further.host, via, { masterId: further.masterId })
      if (!second) return this.retryFarRuling(sessionId)
      ask = second.ask
    }
    if (read < (this.farRuled.get(sessionId) ?? 0)) return
    this.farRuled.set(sessionId, read)
    this.farRetries.delete(sessionId)
    if (ask === 'never' && !this.closed && this.row(sessionId)?.status === 'waiting') this.settleUnasked(sessionId, asked)
  }

  /** Each question by the moment it was asked here, in this process: a request id a new harness used again is another question. */
  private readonly questionAsks = new Map<string, Map<string, number>>()
  private questionAskSeq = 0
  private askOf(sessionId: string, requestId: string): string {
    return `${requestId}\0${this.questionAsks.get(sessionId)?.get(requestId) ?? 0}`
  }

  /** Far reads numbered in the order they were asked, and the newest answered one per thread: an older read's late reply is dropped. */
  private farReads = 0
  private readonly farRuled = new Map<string, number>()

  /** A thread whose master's host did not answer its question's read: the next try's timer and its wait. */
  private readonly farRetries = new Map<string, { timer: ReturnType<typeof setTimeout>; wait: number }>()

  /** The read asked again after a wait that doubles from FAR_RULE_RETRY_MS up to FAR_RULE_RETRY_MAX_MS, while the thread still waits on a question. */
  private retryFarRuling(sessionId: string): void {
    if (this.closed || this.row(sessionId)?.status !== 'waiting' || !this.openQuestions(sessionId).length) return void this.farRetries.delete(sessionId)
    const prior = this.farRetries.get(sessionId)
    if (prior) clearTimeout(prior.timer)
    const wait = prior ? Math.min(prior.wait * 2, FAR_RULE_RETRY_MAX_MS) : FAR_RULE_RETRY_MS
    const timer = setTimeout(() => void this.askFarRuling(sessionId), wait)
    timer.unref?.()
    this.farRetries.set(sessionId, { timer, wait })
  }

  /** The thread's open questions answered with their recommended options, as the rule that it ask him nothing answers them. */
  private settleUnasked(sessionId: string, only?: ReadonlySet<string>): void {
    for (const req of this.openQuestions(sessionId)) {
      if (only && !only.has(this.askOf(sessionId, req.requestId))) continue
      const taken = takenFor(req.questions, UNASKED_QUESTION_REPLY)
      const noted = (): void => {
        for (const line of taken.lines) this.awayNotice(sessionId, 'question', line)
      }
      if (this.answerLive(sessionId, req.requestId, taken.replies)) noted()
      else void this.answer(sessionId, req.requestId, taken.replies).then((settled) => { if (settled && !this.closed) noted() }, () => {})
    }
  }

  /** Whether a thread's master told its threads to ask him nothing (askSettingOf): a thread under a master or a parent, never a thread of his own. */
  private asksNothing(sessionId: string): boolean {
    const meta = this.get(sessionId)
    return !!meta && !!(meta.masterId || meta.parentId) && this.askSettingOf(meta) === 'never'
  }

  /** The drivers register a request's resolver right after its emit: answer
   *  on a microtask, once more on the next tick, then write the card as
   *  usual so the turn never hangs on an answer nobody can give. */
  private decideAway(
    sessionId: string,
    event: Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>,
    decide: (handle: DriverHandle | undefined) => boolean
  ): void {
    const unmark = (): void => {
      const marks = this.deciding.get(sessionId)
      marks?.delete(event.requestId)
      if (marks && !marks.size) {
        this.deciding.delete(sessionId)
        this.askingThrough.delete(sessionId)
      }
    }
    const tryOnce = (): boolean => {
      if (!decide(this.handles.get(sessionId))) return false
      // Every driver emits the resolved row that clears the mark; one that
      // never came must not hold the thread's later cards back.
      setTimeout(unmark, AWAY_DECIDE_GRACE_MS).unref?.()
      return true
    }
    queueMicrotask(() => {
      if (this.closed) return
      if (tryOnce()) return
      setTimeout(() => {
        if (this.closed) return
        if (tryOnce()) return
        unmark()
        this.append(sessionId, event)
        this.append(sessionId, { type: 'status', status: 'waiting', detail: event.type === 'question-request' ? 'awaiting answer' : 'awaiting approval' })
      }, 0)
    })
  }

  /** One quiet row for something decided while the person was away; it
   *  counts toward the return toast. A decision already rowed this away
   *  stretch writes nothing and answers false. */
  awayNotice(sessionId: string, kind: AwayNotice['kind'], text: string): boolean {
    if (kind === 'decision') {
      const seen = this.notedDecisions.get(sessionId) ?? new Set<string>()
      if (seen.has(text)) return false
      seen.add(text)
      this.notedDecisions.set(sessionId, seen)
    }
    const lead = AWAY_LEADS[kind]
    this.append(sessionId, { type: 'notice', kind: 'away', message: `${lead}${text}`, away: { kind, text } })
    // A model-test attempt's decisions stay in its own transcript: never in his Away review (modelTests/fence.ts).
    if (!isTrial(sessionId)) this.away?.count(sessionId)
    return true
  }

  /** Counts one update_notes call: 'stop' once NOTES_STREAK_LIMIT calls
   *  came in a row with no other tool call or real input between (the
   *  tool then refuses and writes nothing). Host lines never reset it. */
  notesStreak(sessionId: string): 'ok' | 'stop' {
    const n = this.notesStreaks.get(sessionId) ?? 0
    if (n >= NOTES_STREAK_LIMIT) return 'stop'
    this.notesStreaks.set(sessionId, n + 1)
    return 'ok'
  }

  /** The flip to away for a workspace: every card already waiting on a thread
   *  of it is answered the same way (a question with its recommended
   *  option; an approval allowed, unless it is a money act raised with
   *  awayDenies). Their rows were written, so they resolve where they
   *  stand. A `run-skip` card (an older host's) allowed is Run now. A thread of
   *  another workspace keeps its card: `flipped` names the threads whose
   *  workspace's answer moved (all of them after a boot). */
  private answerWaitingCards(flipped: (sessionId: string) => boolean): void {
    const waiting = [...this.indexOf().byId.values()].filter((s) => s.status === 'waiting' && !s.archived).map((s) => s.id)
    for (const sessionId of waiting) {
      if (!flipped(sessionId) || !this.awayFor(sessionId)) continue
      // A question kept open across a restart has no harness: its answer starts a turn (answer). An approval's call died with the process.
      // Questions by the thread's own wait (openQuestions), so an old card a dead process left open is never answered here.
      for (const req of this.openQuestions(sessionId)) {
        const taken = takenFor(req.questions, AWAY_QUESTION_REPLY)
        // The rows say what was decided only once the card is settled: one that could not be keeps asking, with no row.
        const noted = (): void => {
          for (const line of taken.lines) this.awayNotice(sessionId, 'question', line)
        }
        if (this.answerLive(sessionId, req.requestId, taken.replies)) noted()
        else void this.answer(sessionId, req.requestId, taken.replies).then((settled) => { if (settled && !this.closed) noted() }, () => {})
      }
      if (!this.handles.has(sessionId)) continue
      for (const req of this.store.unresolvedRequests(sessionId, AWAY_SWEEP_ROWS)) {
        if (req.type === 'question-request') {
          continue
        } else if (this.isCodeCard(sessionId, req.requestId)) {
          // only he has the code: the card stays his
          continue
        } else {
          const allow = !this.pendingAwayDenies.has(`${sessionId}\0${req.requestId}`) && this.awayAllows(sessionId, req.toolName)
          this.awayNotice(sessionId, allow ? 'allowed' : 'approval', approvalLine(req.toolName, req.input, req.title))
          void this.approve(sessionId, req.requestId, allow, allow ? undefined : AWAY_APPROVAL_REPLY)
        }
      }
    }
  }

  /** After a boot: a question kept open across the restart, on a thread whose workspace is already away, is answered as
   *  the flip would have answered it (the host died between his flip and the answer, or the flip came while it was down). */
  answerAwayWaiting(): void {
    if (this.closed) return
    // A workspace whose saved "on" another host may have turned off is not away until it is confirmed (AwayService.on):
    // its cards stay his, and its confirmation is the flip that answers them (awayChanged).
    this.answerWaitingCards(() => true)
    // A far master's host out of reach when its thread asked is asked again now (askFarRuling).
    this.recheckWaiting()
  }

  /** The key of a thread's workspace, read now from its row, the workspace rows and the links (a link made or
   *  removed moves it at this ask). None for a thread this host holds no row for, or whose workspace is gone. */
  awayKey(sessionId: string): string | undefined {
    const meta = this.get(sessionId)
    return meta ? this.awayKeyOf?.(meta) : undefined
  }

  /** The workspaces of the masters this host holds, each key once: the ones whose Away flips a timeline shows
   *  (batchTimeline.ts `away`). */
  masterAwayKeys(): string[] {
    const keys = new Set<string>()
    const keyOf = this.awayKeyOf?.sweep?.() ?? this.awayKeyOf
    for (const s of this.indexOf().byId.values()) {
      if (!s.isMaster || s.parentId || s.archived) continue
      const key = keyOf?.(s)
      if (key) keys.add(key)
    }
    return [...keys]
  }

  /** Who answers this thread's approvals in his place: Full access for what Away allows, else Away for its workspace, else Full access, else nobody (@shared/away askDeciderOf). */
  private askDecider(sessionId: string, verdict?: AwayVerdict): AskDecider {
    return askDeciderOf(this.awayFor(sessionId), this.get(sessionId)?.permission, verdict)
  }

  /**
   * Is the person away for THIS thread: its own workspace's switch, asked
   * now (awayKey). A thread in a repo linked to a job follows the job's; a
   * child follows its own workspace, never its starter's. A thread with no
   * workspace key (no row here, a workspace that is gone) is never away:
   * the reading that never answers for him.
   */
  awayFor(sessionId: string): boolean {
    const key = this.awayKey(sessionId)
    return key ? (this.away?.on(key) ?? false) : false
  }

  private awayDelivery(sessionId: string): AwayDelivery {
    if (!this.awayFor(sessionId)) return false
    return this.quietAway(sessionId) ? 'quiet' : 'normal'
  }

  private awayCatchUp(sessionId: string): string {
    const now = this.awayDelivery(sessionId)
    if ((this.awayToldAs.get(sessionId) ?? false) === now) return ''
    this.awayToldAs.set(sessionId, now)
    return awayBlock(!!now, this.isMaster(sessionId), now ? now === 'quiet' : this.quietAway(sessionId))
  }

  /** Away flipped for some workspaces (away.ts): every running turn of a
   *  workspace whose answer moved hears its own state now; every other
   *  thread of it at its next turn (takeNotices) or its next spawn
   *  (mechanicsFor). A thread of a workspace that did not move hears
   *  nothing. Turning a workspace on also answers its cards already waiting. */
  awayChanged(change: AwayChange): void {
    // Which threads this flip moved, by one reading of the rows and links (this pass is synchronous); what each is told is asked live (awayFor).
    const keyOf = this.awayKeyOf?.sweep?.() ?? this.awayKeyOf
    const flipped = (sessionId: string): boolean => {
      const meta = this.get(sessionId)
      return change.has(meta ? keyOf?.(meta) : undefined)
    }
    for (const sessionId of [...this.notedDecisions.keys()]) {
      if (flipped(sessionId)) this.notedDecisions.delete(sessionId)
    }
    this.answerWaitingCards(flipped)
    for (const [sessionId, handle] of this.handles) {
      if (!flipped(sessionId)) continue
      const status = this.store.getSession(sessionId)?.status
      if (status !== 'running' && status !== 'starting' && status !== 'waiting') continue
      const delivery = this.awayDelivery(sessionId)
      if ((this.awayToldAs.get(sessionId) ?? false) === delivery) continue
      const enabled = !!delivery
      this.awayToldAs.set(sessionId, delivery)
      this.lastActivity.set(sessionId, Date.now())
      const block = awayBlock(enabled, this.isMaster(sessionId), delivery ? delivery === 'quiet' : this.quietAway(sessionId))
      // Codex, Muse and agy take a line into the running turn only as a steer (their whisper); a bare send there is
      // refused or starts a turn of its own. Not taken: the next turn catches up, and a master's settle wakes it.
      // agy takes no send into an open prompt, and a steer while its ask waits on him is untried: its next turn hears it.
      const provider = this.store.getSession(sessionId)?.provider
      const told =
        handle.whisper && provider !== 'claude' && status !== 'waiting'
          ? handle.whisper(block)
          : provider === 'antigravity'
            ? Promise.resolve(false)
            : handle.send(block).then(() => true)
      // This flip's own reply: a refusal of an older one never clears a newer delivery.
      const gen = (this.awayGen.get(sessionId) ?? 0) + 1
      this.awayGen.set(sessionId, gen)
      const untold = (): void => {
        if (this.awayGen.get(sessionId) !== gen || this.awayToldAs.get(sessionId) !== delivery) return
        this.awayToldAs.delete(sessionId)
        // The turn settled before the refusal came: a master already watching is woken with the order now.
        if (enabled && this.awayFor(sessionId) && this.row(sessionId)?.status === 'watching' && !this.draining.has(sessionId)) this.drainReports(sessionId, { wake: true })
      }
      told.then((taken) => {
        if (!taken) untold()
      }, untold)
    }
    this.awayMasters(flipped)
  }

  /** Each thread's newest Away delivery (awayChanged): a reply is matched to the flip it answers. */
  private readonly awayGen = new Map<string, number>()

  /** A master with an open batch, of a workspace that flipped: on, one watching
   *  now wakes with the night order (takeNotices' catch-up) instead of
   *  reading it at its next report, so it plans the night while he is still
   *  there to see it; off, each holds STATUS_BACK_LINE for its next wake (a
   *  running one hears it now), so the first status he reads is current. */
  private awayMasters(flipped: (sessionId: string) => boolean): void {
    for (const masterId of batches()?.openMasters() ?? []) {
      if (!flipped(masterId)) continue
      if (!this.awayFor(masterId)) {
        this.whisper(masterId, STATUS_BACK_LINE, () => !this.awayFor(masterId))
        continue
      }
      // Gone again before its next wake: the return line is no longer true.
      this.dropNotices(masterId, (t) => t === STATUS_BACK_LINE)
      if (this.store.getSession(masterId)?.status !== 'watching' || (this.awayToldAs.get(masterId) ?? false)) continue
      this.drainReports(masterId, { wake: true })
    }
  }

  /** Test seam: what waits for the next message. */
  heldNotices(sessionId: string): string[] {
    return [...(this.notices.get(sessionId) ?? [])]
  }

  /** The context meter moved: once per window, near the compaction point,
   *  the thread is told to write its notes while the window still holds
   *  what they should say. Below half the window counts as a fresh window.
   *  A Claude thread that compacts at its ceiling is measured by the window
   *  that ceiling is the point of (400k is 85% of 471k). */
  private checkNotesReminder(sessionId: string, tokens: number, reported: number | null): void {
    if (!reported || reported <= 0) return
    const thread = this.row(sessionId)
    const window = thread?.provider === 'claude' ? Math.min(reported, claudeCompactCeiling(thread) / COMPACT_SHARE) : reported
    if (tokens < window * NOTES_REMINDER_RESET_FRACTION) {
      this.notesReminded.delete(sessionId)
      return
    }
    if (tokens < window * NOTES_REMINDER_FRACTION || this.notesReminded.has(sessionId)) return
    // Once per cause: a fresh window clears the flag, but only time re-arms
    // the reminder, and never shortly after the thread wrote its notes.
    const now = Date.now()
    if (now - (this.lastNotesReminderAt.get(sessionId) ?? -Infinity) < NOTES_REARM_MS) return
    if (this.notedRecently(sessionId, now)) return
    this.notesReminded.add(sessionId)
    this.lastNotesReminderAt.set(sessionId, now)
    // agy's whisper is a steer: nothing compacts it by itself, so the reminder waits for his next message there.
    if (thread?.provider === 'antigravity') this.holdNotice(sessionId, NOTES_REMINDER_CONTEXT)
    else this.whisper(sessionId, NOTES_REMINDER_CONTEXT)
  }

  /** The thread wrote its notes with update_notes inside NOTES_REARM_MS. */
  private notedRecently(sessionId: string, now = Date.now()): boolean {
    return now - (this.lastNotesAt.get(sessionId) ?? -Infinity) < NOTES_REARM_MS
  }

  /** The reminder turn after a commit without a notes update: the app's
   *  own short turn, marked on the transcript like a completed-turn pass. */
  private async runNotesReminder(sessionId: string): Promise<void> {
    if (this.closed) return
    if (this.isTreePaused(sessionId)) return
    const asked = this.haltsOf(sessionId)
    // His Pause or Stop, read where the turn is chosen: after the harness is readied and again at the driver's own
    // handoff (`still`), after whatever it awaited, his Stop's mark on disk too. Its marker is written at the handoff
    // alone (R1-O6, R2-S6, R4-S3).
    const standing = (): boolean => !this.closed && !this.isTreePaused(sessionId) && this.haltsOf(sessionId) === asked && !this.stopMarked(sessionId)
    let handed = false
    const hand = (): boolean => {
      if (!standing()) return false
      if (!handed) {
        handed = true
        this.append(sessionId, { type: 'turn-pass', actions: ['Notes'] })
        this.lastActivity.set(sessionId, Date.now())
      }
      return true
    }
    // The reminder stays owed, with no claim on it, when it does not go.
    const owe = (): void => {
      this.notesDue.add(sessionId)
      this.notesReminderSent.delete(sessionId)
    }
    try {
      await this.rebootIfStale(sessionId)
      const handle = await this.handleFor(sessionId)
      if (this.closed) return
      if (!standing()) return owe()
      await handle.send(NOTES_REMINDER_COMMIT, undefined, { still: hand })
      // A driver that never asks: handed with the send.
      hand()
    } catch {
      if (!handed) owe()
      this.drainSettled(sessionId)
    }
  }

  // ── message queue (queueing + steering) ────────────────────────────

  onQueue(listener: QueueListener): () => void {
    this.queueListeners.add(listener)
    return () => this.queueListeners.delete(listener)
  }

  /** The queue as the wire sees it: an echoed item (a held-back boot's first
   *  message, a retry the harness refused) is marked `stored`, its user row
   *  being on the transcript already, so the composer shows it once. */
  queueList(sessionId: string): QueuedMessage[] {
    return (this.queues.get(sessionId) ?? []).map((m) => (m.echoed ? { ...m, stored: true } : m))
  }

  private notifyQueue(sessionId: string): void {
    const items = this.queueList(sessionId)
    this.saveQueue(sessionId)
    // A sister's queue is hers alone (a question that arrived as her compaction began waits there): no socket, list or
    // mirror hears of it, or her id would be on the wire (docs/agents/sister.md "Hidden").
    if (this.store.sisterOf(sessionId)) return
    for (const l of this.queueListeners) l(sessionId, items)
  }

  /** Every queue is on disk, whole, from the change that made it (`saved_queues`), in one transaction with the rows of
   *  the same step: a message is saved before its sender hears it waits, and its copy goes with what took its place. */
  private saveQueue(sessionId: string): void {
    // A host going down keeps what it saved: an item in its handoff is found at boot.
    if (this.closed) return
    // The item a release took stays saved at the head, marked, until its last check hands it over; after that the claim
    // stands, but the item is no longer saved.
    const claim = this.handing.get(sessionId)
    const held = claim && !claim.handed ? claim.item : undefined
    const waiting = this.queues.get(sessionId) ?? []
    const queue: (QueuedMessage & { handing?: boolean })[] = [...(held && !waiting.some((m) => m.id === held.id) ? [{ ...held, handing: true }] : []), ...waiting]
    // His halts are counted from the boot: a saved count would mean nothing to the next one.
    const kept = this.store.getSession(sessionId) ? queue.filter((m) => !m.passing).map(({ haltsAt: _bound, ...m }) => m) : []
    this.store.flushEvents(() => this.store.putSavedQueue(sessionId, kept))
  }

  /** A message composed mid-turn. With `opts.steer` (the composer's Steer),
   *  and for a master always (CLAUDE.md "Master threads"), it goes straight
   *  into the live turn: the transcript keeps the user row, the harness
   *  reads it now, and a wait_for_agent in flight returns on it (nextSteer).
   *  Attachments and a front-queued retry always queue. The answer says
   *  which happened, so a caller never looks for its text in the list. */
  queueAdd(sessionId: string, text: string, opts?: QueuedSendOpts, front = false): QueueAddResult {
    this.assertNotMoving(sessionId)
    this.admitMessage(sessionId, opts?.by)
    // A board's order while the master waits on a question would be taken as its answer: refused, in words the phone
    // and the desktop know, so they open the master and he sees the card. Judged here, where the order is taken, so a
    // card that opened after the press was drawn is covered too. At admission only: an order already taken that comes
    // back here (a harness that refused it mid-turn, a send's retry: front, echoed or carrying its steer id) goes
    // back to the queue with its id and its row, and waits behind the card; it never answers it (answerByMessage).
    const admission = !front && !opts?.echoed && !opts?.steerId
    if (opts?.order && admission && this.openQuestions(sessionId).length) throw new Error(ORDER_WAITS_ON_QUESTION)
    // Nor one its master cannot start now: refused in what holds it, so no press reads Sent while nothing will run it.
    const held = opts?.order && admission ? this.orderHold(sessionId) : null
    if (held) throw new Error(held)
    if (turnByOf(opts?.by) !== 'app') this.writtenSince.set(sessionId, true)
    const { steer, ask: marked, ...kept } = opts ?? {}
    const rest: QueuedSendOpts = asksQuestion(text, marked) ? { ...kept, ask: true } : kept
    const item: QueuedMessage = { id: nanoid(10), text, ts: Date.now(), ...rest }
    // Queue or Steer, his message into a thread that waits on a question answers the card (answerByMessage). With
    // files it goes into the turn the card held, as Send now does; with no harness behind the card it is the next
    // turn, ahead of what was queued before it.
    const behindCommand = this.compactions.has(sessionId) || (this.queues.get(sessionId)?.some(isQueuedCommand) ?? false)
    const command = isQueuedCommand({ text, ...rest })
    // One compaction at a time: a /compact while one waits in the queue or runs is that one (Compact, then ⌥⏎;
    // two quick presses), decided here, once, for every window.
    if (command && !front && !rest.echoed) {
      const waiting = this.queues.get(sessionId)?.find(isQueuedCommand)
      if (waiting) return { kind: 'queued', item: waiting }
      if (this.compactions.has(sessionId) || this.owesCompaction(sessionId)) return { kind: 'steered', id: item.id }
    }
    // A /compact, or a message waiting behind one (Compact, then send), never answers a card.
    const card = front || rest.echoed || command || behindCommand ? null : this.answerByMessage(sessionId, text, { by: rest.by, files: !!rest.attachments?.length, ask: rest.ask, order: rest.order, provider: rest.provider, model: rest.model, forward: rest.forward })
    if (card === 'answered') return { kind: 'steered', id: item.id }
    if (card === 'steer') {
      const steerId = randomUUID()
      void this.send(sessionId, text, { ...rest, steer: true, steerId }).catch(() => {
        if (this.closed) return
        // Send's own failures re-queue themselves; one that got here before its row was written has no row to echo.
        this.queueAdd(sessionId, text, { ...rest, steerId, ...(this.hisSteers.has(steerId) ? { echoed: { first: false } } : {}) }, true)
        this.stampSteer(sessionId, steerId, 'queued')
      })
      return { kind: 'steered', id: item.id }
    }
    if (card === 'stale') front = true
    // A command (/compact) is never steered in, nor answers a card: as words in a running turn it compacts nothing.
    // Nor does a message steer past one waiting in the queue: it is the turn after the compaction.
    const queuedCommand = behindCommand
    // Nor while a Stop waits on its receipt: a steer in flight then could be cancelled unseen.
    // Nor past a start the scheduler owes: the owed start goes first (`owesStart`).
    const steerable = !front && !rest.attachments?.length && !command && !queuedCommand && !this.awaitingReceipt.has(sessionId) && !this.owesStart(sessionId)
    const steered = steerable && (steer || this.isMaster(sessionId)) ? this.steerLive(sessionId, text, rest.by, rest.ask, rest.forward, rest.order, rest.orderId) : null
    if (steered) {
      // Kept for the caller that asks at once (steerOutcome); gone once it is known.
      this.steerOutcomes.set(item.id, steered)
      void steered.then(() => queueMicrotask(() => this.steerOutcomes.delete(item.id)))
      return { kind: 'steered', id: item.id }
    }
    const q = this.queues.get(sessionId) ?? []
    if (front) q.unshift(item)
    else q.push(item)
    this.queues.set(sessionId, q)
    this.notifyQueue(sessionId)
    // The turn may have settled while the user was typing; a watching
    // thread's harness is idle behind its background work and takes a turn.
    // A /compact also starts on a thread that failed or stopped ("Compact,
    // then send" there), its message the turn after it.
    const status = this.store.getSession(sessionId)?.status
    // So does the message of "Compact, then send" whose compaction failed before it arrived.
    const afterFailure = status === 'error' || status === 'stopped'
    // A board order starts a failed or stopped master too: his press is the message it waits for.
    const settled = status === 'idle' || status === 'watching' || (afterFailure && (command || this.compactionFailed.delete(sessionId) || !!rest.order))
    if (settled && !this.isTreePaused(sessionId) && !this.owesStart(sessionId)) {
      // His own word added to an archived thread's queue brings the thread back, as one he sends does.
      if (admission && opts?.by && writtenByOwner(opts.by)) this.revive(sessionId)
      this.drainQueue(sessionId)
    }
    return { kind: 'queued', item }
  }

  /** What keeps a board order from starting its master now, in words for his press; null when it starts, or waits only
   *  for the turn running now. A paused tree, or a start the scheduler still owes (the running cap, `after`). */
  private orderHold(sessionId: string): string | null {
    // Judged on the records, never the row: a picked start reads starting while it still boots. The holds that last
    // are refused in words; the short ones (a compaction, a release, a receipt) let the order wait its turn.
    const hold = this.queueHold(sessionId)
    if (hold === 'paused') return ORDER_HELD_PAUSED
    if (hold === 'owed') return ORDER_HELD_UNSTARTED
    if (hold === 'recovery') return ORDER_HELD_RECOVERY
    return null
  }

  /** The one list of what holds a thread's queue, first first: his pause of the tree, a start the scheduler owes, a
   *  compaction, a Stop's late receipt, a release in flight (draining) or in preparation, a recovery the host owes. The
   *  drain returns on any; Send now answers queued on any but the drain's own two; an order is refused in words on the
   *  three that last. */
  private queueHold(sessionId: string): 'paused' | 'owed' | 'compaction' | 'receipt' | 'draining' | 'release' | 'recovery' | null {
    if (this.isTreePaused(sessionId)) return 'paused'
    if (this.owesStart(sessionId)) return 'owed'
    if (this.compactions.has(sessionId)) return 'compaction'
    if (this.awaitingReceipt.has(sessionId)) return 'receipt'
    // A release still in preparation before the drain's own flag: until its handoff it is the hold Send now waits on.
    if (this.handing.has(sessionId)) return 'release'
    if (this.draining.has(sessionId)) return 'draining'
    if (this.resumer.owes(sessionId)) return 'recovery'
    return null
  }

  /** The receipt of a board order the harness may have taken (`SteerUncertain`): sent, marked uncertain, so only its own
   *  echo says received. An old Queued moves on; a received echo or his Stop's verdict stands. */
  private stampUncertain(sessionId: string, id: string | undefined): void {
    if (!id) return
    const prev = this.steers.get(sessionId)?.get(id)
    if (prev && prev.state !== 'queued') return
    this.stampSteer(sessionId, id, 'sent', { uncertain: true })
  }

  /** The composer's Queue compact (`queue.compactNext`): /compact first in the queue, in one step. One compaction at a
   *  time, as `queueAdd` decides for a /compact at the back: one already waiting is this one, and one running answers
   *  as that one. `queueAdd`'s front is a retry's and skips that rule, so this press never reaches it with one there. */
  queueCompactNext(sessionId: string, opts?: QueuedSendOpts): QueueAddResult {
    const waiting = this.queues.get(sessionId)?.find(isQueuedCommand)
    if (waiting) return { kind: 'queued', item: waiting }
    if (this.compactions.has(sessionId)) return { kind: 'steered', id: nanoid(10) }
    return this.queueAdd(sessionId, COMPACT_COMMAND, opts, true)
  }

  queueRemove(sessionId: string, messageId: string): void {
    const q = this.queues.get(sessionId)
    if (!q) return
    this.queues.set(
      sessionId,
      q.filter((m) => m.id !== messageId)
    )
    this.notifyQueue(sessionId)
  }

  queueUpdate(
    sessionId: string,
    messageId: string,
    patch: {
      text?: string
      provider?: string | null
      model?: string | null
      reasoning?: string | null
    },
    /** who changed it: a message whose words someone else rewrote is that one's, not his (the Outbox reads only his own) */
    by?: UserTextBy
  ): void {
    const q = this.queues.get(sessionId)
    if (!q) return
    const field = <T extends string>(value: T | null | undefined, current: T | undefined) =>
      value === undefined ? current : value === null ? undefined : value
    const apply = (m: QueuedMessage): QueuedMessage => ({
      ...m,
      ...(patch.text !== undefined && patch.text !== m.text && by ? { by } : {}),
      text: patch.text ?? m.text,
      provider: field(patch.provider as ProviderId | null | undefined, m.provider),
      model: field(patch.model, m.model),
      reasoning: field(patch.reasoning as SessionMeta['reasoning'] | null, m.reasoning)
    })
    this.queues.set(
      sessionId,
      q.map((m) => (m.id === messageId ? apply(m) : m))
    )
    this.notifyQueue(sessionId)
  }

  queueReorder(sessionId: string, order: string[]): void {
    const q = this.queues.get(sessionId)
    if (!q) return
    const byId = new Map(q.map((m) => [m.id, m]))
    const next = order.flatMap((id) => byId.get(id) ?? [])
    for (const m of q) if (!order.includes(m.id)) next.push(m)
    this.queues.set(sessionId, next)
    this.notifyQueue(sessionId)
  }

  /** Send a queued message NOW. Claude injects into the live turn; a
   *  provider that can't steer throws mid-turn, and the message falls
   *  back to the FRONT of the queue (sends next). */
  /** Where it went, on the send's own record: 'queued' when it stays held (here or put back), the send's outcome
   *  otherwise; null when no such item waits here (another press or the drain took it), which says nothing of it. */
  async queueSteer(sessionId: string, messageId: string): Promise<SendOutcome | null> {
    // Held: it stays queued and goes after (`queueHold`). A recovery owed is the drain's hold alone: his Send now goes
    // on, as before, and into a released turn it is a steer.
    const hold = this.queueHold(sessionId)
    if (hold && hold !== 'recovery' && hold !== 'draining') return 'queued'
    const q = this.queues.get(sessionId) ?? []
    const item = q.find((m) => m.id === messageId)
    if (!item) return null
    // A board order waits behind a card that is open: it is never its answer, and Send now leaves it where it is.
    if (item.order && this.openQuestions(sessionId).length) return 'queued'
    const status = this.store.getSession(sessionId)?.status
    // A queued /compact runs when the turn ends; as a steer it would compact nothing.
    if ((status === 'running' || status === 'starting' || status === 'waiting') && isQueuedCommand(item)) return 'queued'
    // Nothing goes into a compaction the queue released, nor past one still waiting: it is the turn after.
    // Nor ahead of the steers a Stop is about to send again.
    if (this.compactions.has(sessionId) || this.awaitingReceipt.has(sessionId)) return 'queued'
    if (q.slice(0, q.indexOf(item)).some(isQueuedCommand)) return 'queued'
    this.queues.set(
      sessionId,
      q.filter((m) => m.id !== messageId)
    )
    // Send now owns it through preparation too: it leaves the saved queue only at its handoff.
    const release = this.handOff(sessionId, item)
    // A /compact goes as the drain sends it: it takes the one compaction record first, which its turn's settle ends, and
    // a compaction that did not go lets it go.
    const command = isQueuedCommand(item)
    if (command) this.compactions.add(sessionId)
    // Into a live turn it is a steer: the user row carries an id and the
    // harness reads the text wrapped like the composer's steer. A turn
    // waiting on a card of the person's is live too: the harness holds the
    // text until they answer, and the bubble says so (steerWait.ts).
    const live = (status === 'running' || status === 'starting' || status === 'waiting') && this.handles.has(sessionId)
    // An order whose row is written (an echo) steers under the receipt id that row carries, so its one row hears it.
    const steerId = item.steerId ?? (live ? ((item.echoed ? item.receiptId : undefined) ?? randomUUID()) : undefined)
    // Its outcome is the answer, so the harness's receipt is asked (a Codex turn/start taken or refused).
    // His Stop or Pause since this press ends it too: one `still` with the release's (sendTurn's stand-down).
    const opts = { ...item, ...(steerId ? { steerId } : {}), ...(live ? { steer: true } : {}), receipt: true, released: true, ...release.opts, haltsAt: (item as QueuedSendOpts).haltsAt ?? this.haltsOf(sessionId) }
    try {
      const outcome = await this.send(sessionId, item.text, opts)
      if (command && outcome !== 'sent') this.compactions.delete(sessionId)
      release.done(outcome)
      return outcome
    } catch (error) {
      if (command) this.compactions.delete(sessionId)
      release.back(error)
      if (steerId) this.stampSteer(sessionId, steerId, 'queued')
      return 'queued'
    } finally {
      release.done()
    }
  }

  /** A release takes a queue item (drainQueue, Send now): it stays saved until the driver's last check hands it over.
   *  That check passes only while the release still holds it and the thread is not torn down (an Archive or Delete
   *  since); passing it is the handoff, which takes it off the saved queue. `done` lets go of it whatever the send did
   *  (it went, went back to the queue, or became the start owed), except on a host going down, which keeps it saved. */
  private handOff(sessionId: string, item: QueuedMessage): { opts: Pick<SendArgs, 'still' | 'handing'>; done: (outcome?: SendOutcome) => void; back: (error?: unknown) => void } {
    // The row's status at the take, for an uncut pause of the release (`pauseTree`).
    const token = { item, back: false, handed: false, missed: false, was: this.row(sessionId)?.status ?? null }
    const haltsAt = this.haltsOf(sessionId)
    const pausesAt = this.pausesOf(sessionId)
    this.handing.set(sessionId, token)
    this.notifyQueue(sessionId)
    const holds = (): boolean => !this.closed && this.handing.get(sessionId) === token && !this.tornDown(sessionId)
    const done = (_outcome?: SendOutcome): void => {
      if (this.closed || this.handing.get(sessionId) !== token) return
      this.handing.delete(sessionId)
      this.notifyQueue(sessionId)
      // A settle the claim held back gives the queue another look now, from idle or watching only: a steer taken into an
      // old turn that settled opened none, while a turn the release opened says running (the drivers say so at their
      // dispatch, Codex's turn of its own included). A refused head went back through `back`, which never asks for a
      // look, so it is not retried by itself.
      if (token.missed)
        setTimeout(() => {
          if (!this.closed) this.drainIfSettled(sessionId, false)
        }, 0)
    }
    // The one way a released item goes back into the queue, whatever sent it back (his Stop or Pause, an Archive, a
    // harness that would not start or takes no words mid-turn, a refused start, even one the driver had taken): once,
    // as the release's current copy (the echo once its row is written, so it is never written twice) to the front, and
    // the reason on the row when there is one. A host going down keeps the saved copy for the boot; a deleted thread
    // keeps nothing.
    const back = (error?: unknown): void => {
      if (this.closed || token.back) return
      token.back = true
      if (this.handing.get(sessionId) === token) this.handing.delete(sessionId)
      if (this.store.getSession(sessionId)) {
        const item: QueuedMessage = error === undefined ? token.item : { ...token.item, refused: true }
        this.queues.set(sessionId, [item, ...(this.queues.get(sessionId) ?? []).filter((m) => m.id !== token.item.id)])
        if (error !== undefined) this.refusedOnRow(sessionId, error, 'idle')
      }
      this.notifyQueue(sessionId)
    }
    return {
      opts: {
        // Passing is the handoff. Asked again after it (Codex's turn of its own after a refused steer), it answers for
        // the teardown alone; his Stop or Pause since the release is the halt count's, read with it (sendTurn).
        still: () => {
          if (token.handed) return !this.closed && !this.tornDown(sessionId)
          const ok = holds()
          if (ok) {
            // The saved copy retires here; the claim stands until the result (accepted, refused or uncertain).
            token.handed = true
            this.notifyQueue(sessionId)
          }
          return ok
        },
        handing: {
          holds,
          // Its row is written: saved from now as the echo a retry sends, so a boot never writes the row again.
          stored: (retry) => {
            if (this.handing.get(sessionId) !== token) return
            token.item = { ...retry, id: item.id, text: item.text, ts: item.ts }
            this.saveQueue(sessionId)
          },
          back,
          // His Stop since the take, told from his Pauses by the two counters (`startQueued`'s `cause`).
          stopped: () => this.haltsOf(sessionId) - haltsAt > this.pausesOf(sessionId) - pausesAt
        }
      },
      done,
      back
    }
  }

  // ── completed-turn pass (workspace setting) ────────────────────────

  /** At turn-complete: arm the pass when the session's workspace asks for
   *  one. Root implementation/orchestration threads only, and never off
   *  the pass's own turn. */
  private armTurnPass(sessionId: string): void {
    if (this.passActive.has(sessionId)) return
    const meta = this.store.getSession(sessionId)
    if (!meta || meta.parentId || this.isTreePaused(sessionId)) return
    if (meta.threadType !== 'implementation' && meta.threadType !== 'orchestration') return
    const workspaceId = meta.projectId
      ? this.store.getProject(meta.projectId)?.workspaceId
      : meta.workspaceId
    if (!workspaceId) return
    const pass =
      (meta.projectId && this.getProjectTurnPass(meta.projectId)) || this.getTurnPass(workspaceId)
    if (passEnabled(pass)) this.passPending.set(sessionId, pass)
  }

  /** Inject the pass as its own turn: a `turn-pass` marker event (the
   *  transcript's highlight boundary), then the instruction straight to
   *  the harness — no user-text bubble, this is the app talking. */
  private async runTurnPass(sessionId: string, pass: TurnPass): Promise<void> {
    if (this.closed) return
    if (this.isTreePaused(sessionId)) return
    const active = { pass, handed: false }
    this.passActive.set(sessionId, active)
    const owns = (): boolean => this.passActive.get(sessionId) === active
    const asked = this.haltsOf(sessionId)
    // His Pause or Stop, read after the last wait here and again at the driver's own handoff (`still`), his Stop's mark
    // on disk too; the marker is written at the handoff alone, and a pass that does not go stays owed, with no claim on
    // it (R1-O6, R2-S6, R4-S3).
    const standing = (): boolean => owns() && !this.closed && !this.isTreePaused(sessionId) && this.haltsOf(sessionId) === asked && !this.stopMarked(sessionId)
    const hand = (): boolean => {
      if (!standing()) return false
      if (!active.handed) {
        active.handed = true
        this.notesStreaks.delete(sessionId)
        this.append(sessionId, { type: 'turn-pass', actions: passActions(pass) })
        this.lastActivity.set(sessionId, Date.now())
      }
      return true
    }
    // Reports whose text rides in the notices this pass takes.
    let carried: AgentReport[] = []
    try {
      await this.rebootIfStale(sessionId)
      if (!owns()) return
      const handle = await this.handleFor(sessionId)
      if (this.closed) return
      const meta = this.store.getSession(sessionId)
      const project = meta?.projectId ? this.store.getProject(meta.projectId) : null
      const steps: string[] = []
      // A skill's own git flow (side worktrees, feature branches) must not
      // strand the turn's work: the pass checks the repo's real state and
      // opens with fold-back steps when it diverged — detected, not
      // trusted to the model's memory.
      if (project && (await isGitRepo(project.cwd))) {
        if (this.closed) return
        const known = [
          ...this.store.listProjects().map((p) => p.cwd),
          ...this.store.listWorkspaces().map((w) => w.path)
        ]
        const strays = await strayWorktrees(project.cwd, known)
        if (strays.length) {
          const list = strays
            .map((s) => `${s.dir}${s.branch ? ` (branch ${s.branch})` : ''}`)
            .join(', ')
          steps.push(
            `This repo has git worktree(s) the app does not manage: ${list}. If this work created one, land its changes in the project checkout at ${project.cwd} FIRST, then remove it (git worktree remove) and delete its temporary branch. Leave any you did not create alone.`
          )
        }
        const now = await currentBranch(project.cwd)
        if (this.closed) return
        if (project.branch && now && now !== project.branch) {
          steps.push(
            `The project checkout ${project.cwd} is on branch ${now}, not the project branch ${project.branch}. Carry the work onto ${project.branch} and check it out before anything else.`
          )
        }
      }
      if (pass.verify) {
        steps.push(
          "Verify the work from the turn that just ended: run the project's checks (typecheck, tests, lint — whatever the project defines) and fix what fails."
        )
      }
      if (pass.build) {
        const build = project ? await this.effectiveBuild(project.id) : null
        steps.push(
          build
            ? `Create a build by running \`${build.command}\` in ${project!.cwd} and say where it landed; fix the build if it breaks.`
            : "Create a build with the project's build command and say where it landed; fix the build if it breaks."
        )
      }
      if (pass.commit !== 'off') {
        if (this.closed) return
        const where = this.plainFolderOf(sessionId)
          ? `, in the checkout you opened or in each repo inside ${meta!.cwd} you changed (the folder itself is no repo),`
          : project?.branch
          ? ` in ${project.cwd} to the project branch ${project.branch}`
          : ' to the current branch'
        // A reviewed project lands through merge_branch (mergeReview.ts):
        // the push is the tool's, after the review.
        const reviewed = this.effectiveReview(meta?.projectId ?? null).settings.beforeMerge
        steps.push(
          `Commit every change from this work${where} with a clear message${
            pass.commit === 'push'
              ? reviewed
                ? ', then land it with the merge_branch app tool (this project reviews before merge; never git push or fast-forward the project branch yourself)'
                : ', then push that branch to origin'
              : ''
          }.`
        )
      }
      if (this.closed) return
      // His Pause or Stop during the prep above: read after its last wait, where the turn is chosen. The pass stays owed
      // for the next settle, and no marker is written (R1-O6).
      if (!owns()) return
      if (!standing()) {
        this.passPending.set(sessionId, pass)
        this.passActive.delete(sessionId)
        return
      }
      // A settle with an unfinished list is housekeeping, not a finish
      // line — the pass must not read as "the work is done".
      const tally = this.tasksOf(sessionId)
      const unfinished =
        tally && tally.done < tally.total
          ? `\nThe task list shows only ${tally.done}/${tally.total} tasks completed — this pass only tidies what exists. End by saying plainly that the work is UNFINISHED and what remains, so the user can resume it.`
          : ''
      void this.armBaseline(sessionId)
      const held = this.takeNotices(sessionId)
      const notices = held.text
      carried = this.takeCarried(sessionId)
      await handle.send(
        `${notices ? `${notices}\n\n` : ''}<turn-pass>\nThe turn settled. The completed-turn setting now asks you to:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nThese are the project's own completion settings — they OVERRIDE any branch, worktree, PR, or completion convention a skill or other instruction gave earlier in this thread. If the turn changed nothing to verify, build, or commit, say so in one short line and stop. Never start new feature work in this pass.${unfinished}\n</turn-pass>`,
        undefined,
        { still: hand, ...(notices || carried.length ? { receipt: true } : {}) }
      )
      hand()
      this.sentReports(sessionId, carried)
      held.heard()
    } catch {
      // Harness refused (gone, mid-restart), or his Pause or Stop at the handoff: settle back to normal flow, the pass
      // still owed when its text never went (R2-S6).
      this.parkReports(sessionId, carried)
      if (!owns()) return
      this.passActive.delete(sessionId)
      if (!active.handed) this.passPending.set(sessionId, pass)
      this.drainSettled(sessionId)
    }
  }

  // ── subagent settle reports (dormant supervision) ──────────────────

  /** Hand a subagent's settle report to the parent harness directly — the
   *  model must see it, the chat must not: no user-text event, no queue
   *  entry, no pass stamping. Idle parents get it now, busy ones at their
   *  next settle, ahead of queued user messages (a queued message opens a
   *  fresh round; the report belongs to the round that spawned the agent). */
  /** A usage cap with no other account for the model: hold the thread's
   *  wakes (each would hit the same cap and write another card), with a
   *  timer to the cooldown's lift when the gateway knows it. */
  private holdForCap(sessionId: string, account: string | null): void {
    const meta = this.store.getSession(sessionId)
    const picked = meta ? pickedProviderOf(meta.provider, meta.model) : null
    if (!meta || !picked) return
    const prior = this.capHolds.get(sessionId)
    if (prior) clearTimeout(prior)
    const at = this.limits?.capLiftsAt?.(picked, meta.model ?? null, account) ?? null
    const wait = at === null ? null : at - Date.now()
    const timer = wait !== null && wait > 0 ? setTimeout(() => this.releaseCapHold(sessionId, { drain: true }), wait) : null
    timer?.unref?.()
    this.capHolds.set(sessionId, timer)
  }

  /** End a cap hold; `drain` sends what parked meanwhile when the thread is
   *  between turns (a tune, a reroute, the lift). Answers whether one was held. */
  private releaseCapHold(sessionId: string, opts: { drain?: boolean } = {}): boolean {
    if (!this.capHolds.has(sessionId)) return false
    const timer = this.capHolds.get(sessionId)
    if (timer) clearTimeout(timer)
    this.capHolds.delete(sessionId)
    const status = this.store.getSession(sessionId)?.status
    if (opts.drain && (status === 'idle' || status === 'watching') && !this.isTreePaused(sessionId)) {
      // A thread the host owes a resume continues its cut turn at the resumer's next look, and what parked rides along
      // (drainReports holds it till then); any other takes the parked wakes alone.
      if (this.resumer.owes(sessionId)) this.resumer.kick(0)
      else this.drainSettled(sessionId)
    }
    return true
  }

  /** Parks a report for the thread and says whether it is kept (on disk, until the send that carries it is out):
   *  false from a registry that has closed, which keeps nothing. A sender with a record of its own of what it owes
   *  (a landing's promise, mergeReview.ts) lets that record go only on true. `failed`: the turn it was to start here
   *  and now did not start, and why; the report stays parked. */
  deliverAgentReport(sessionId: string, report: AgentReport, opts: { hold?: boolean; failed?: (err: unknown) => void } = {}): boolean {
    if (this.closed) return false
    if (this.store.getSession(report.agentId) && report.agentId !== sessionId) this.admitThreadWrite(sessionId, report.agentId)
    // A report is a model's next input: a guest link's address in it (a child's reply, a far host's) reads as its chip.
    // One settle an agent: a newer one takes the place of the one still parked, whose reply it repeats or outdates.
    const same = (r: AgentReport): boolean => !!report.settle && !!r.settle && (r.settleKey ?? r.agentId) === (report.settleKey ?? report.agentId)
    const parked = this.pendingReports.get(sessionId) ?? []
    // A held report that takes a due one's place is due: the wake the older one was owed is still owed.
    const held = !!opts.hold && !parked.some((r) => same(r) && !r.held)
    report = { ...report, text: maskGuestAddresses(report.text), ...(held ? { held: true } : {}) }
    const list = parked.filter((r) => !same(r))
    list.push(report)
    this.pendingReports.set(sessionId, list)
    this.saveParked(sessionId)
    // A held report starts no turn: it is read with whatever wakes the thread next.
    if (report.held) return true
    const status = this.store.getSession(sessionId)?.status
    if ((status === 'idle' || status === 'watching') && !this.isTreePaused(sessionId)) {
      // A master he stopped: the report waits for his next send, which carries it (R2-S3).
      if (this.heldByStop(sessionId)) {
        if ((this.queues.get(sessionId)?.length ?? 0) > 0) this.drainQueue(sessionId)
      } else this.drainSettled(sessionId, opts.failed)
    }
    return true
  }

  /** A master he stopped: its report wakes wait for his next send, which carries them, across a restart too (R2-S3,
   *  R3-O1, R4-S2). */
  private heldByStop(sessionId: string): boolean {
    return this.isMaster(sessionId) && this.stopMarked(sessionId)
  }

  /** His Stop, one durable decision for the turn (R4-S2): written the moment the host commits to the interrupt, before
   *  any wait; read by boot recovery, by every host-made send (report wakes, the pass, the notes reminder, a boot
   *  nudge) and by the settle; cleared by the next turn he permits (his message, a steer of his sent again, his
   *  Continue or Resume). */
  private recordStop(sessionId: string): void {
    this.store.setSetting(`${STOP_MARK}${sessionId}`, String(Date.now()))
  }

  /** The turn he permits after a Stop (R4-S2). */
  permitAfterStop(sessionId: string): void {
    if (this.stopMarked(sessionId)) this.store.setSetting(`${STOP_MARK}${sessionId}`, null)
  }

  /** Whether his Stop stands for the thread: no turn he permits has started since (R4-S2). */
  stopMarked(sessionId: string): boolean {
    return this.store.getSetting(`${STOP_MARK}${sessionId}`) !== null
  }

  /** Whether a report waits that is owed a turn of its own (a held one rides another's). */
  private reportsDue(sessionId: string): boolean {
    return this.pendingReports.get(sessionId)?.some((r) => !r.held) ?? false
  }

  /** The thread has read this agent's settle in a tool's answer (wait_for_agent, check_agent: orchestration.ts
   *  `collected`): the report of it still parked for the thread's next turn is dropped, so the turn's end does not
   *  wake it with a reply it has. A report a send has already claimed goes out with that send. */
  dropSettleReports(sessionId: string, agentId: string, upTo?: number, settleSeq?: number): void {
    const list = this.pendingReports.get(sessionId)
    // Another host's read holds the settle it names and older ones (by their fixed ids, `settleSeq`), else, from a host
    // that names none, the settles its host read by then; never a give-up's reason.
    const far = (r: AgentReport): boolean =>
      !r.gaveUp &&
      (settleSeq !== undefined && r.settleSeq !== undefined ? r.settleSeq <= settleSeq : upTo !== undefined && r.settledAt !== undefined && r.settledAt <= upTo)
    const read = (r: AgentReport): boolean => !!r.settle && r.agentId === agentId && (upTo === undefined && settleSeq === undefined ? true : far(r))
    if (this.closed || !list?.some(read)) return
    const rest = list.filter((r) => !read(r))
    if (rest.length) this.pendingReports.set(sessionId, rest)
    else this.pendingReports.delete(sessionId)
    this.saveParked(sessionId)
  }

  /**
   * Wake a watching thread with one line of the host's own (statusWake.ts: a master's fresh status), only when
   * nothing else is about to start its turn: it watches its batch (a master he stopped idles and is left alone), it
   * is not paused, held or failed, and no message of his is queued and no report parked (the turn that is coming
   * reads the held lines anyway). The line is this send's own, after the news the wake reads: it is never held,
   * parked or kept on disk, so a wake that does not start, or whose send fails, says nothing later, when it would no
   * longer be true. `drop` names held lines the wake's own line stands in for. Answers whether the wake started.
   */
  wakeSettled(sessionId: string, text: string, drop: readonly string[] = []): boolean {
    if (this.closed) return false
    if (this.store.getSession(sessionId)?.status !== 'watching' || this.stopWatching.has(sessionId)) return false
    if (this.folds.get(sessionId)?.failure) return false
    if (this.awaitingReceipt.has(sessionId)) return false
    // A report owed a turn of its own is about to wake it; a held one rides this wake.
    if ((this.queues.get(sessionId)?.length ?? 0) > 0 || this.reportsDue(sessionId)) return false
    if (!this.drainReports(sessionId, { line: text })) return false
    // The drain reads the held lines after its first await: the stale line the wake stands in for goes before it does.
    if (drop.length) this.dropNotices(sessionId, (held) => drop.includes(held))
    return true
  }

  /** Whether a line is held for the thread's next wake (statusWake.ts: a moved finish the master has yet to read). */
  holdsNotice(sessionId: string, is: (text: string) => boolean): boolean {
    return (this.notices.get(sessionId) ?? []).some(is)
  }

  /** A settled thread takes what waits for it as ONE turn: the person's
   *  next message when one is queued, carrying the held notices and every
   *  parked report ahead of it (drainQueue), else the reports alone. The
   *  app's own lines never spend a turn of their own while the person's
   *  text waits, and a report never wakes the thread without it. */
  private drainSettled(sessionId: string, failed?: (err: unknown) => void): void {
    if (this.closed) return
    if (this.awaitingReceipt.has(sessionId)) return
    if ((this.queues.get(sessionId)?.length ?? 0) > 0) this.drainQueue(sessionId)
    else this.drainReports(sessionId, failed ? { failed } : {})
  }

  /** The parked reports, off the list and onto the transcript as their
   *  rows; their texts joined, '' when none. The caller sends them. */
  private takeReports(sessionId: string): { items: AgentReport[]; text: string } {
    const list = this.pendingReports.get(sessionId)
    if (!list?.length) return { items: [], text: '' }
    const items = this.withinReach(sessionId, list.splice(0))
    this.pendingReports.delete(sessionId)
    // Claimed for a send that has not gone out yet: they stay on disk until it has (sentReports), so a restart in
    // between, however long the message waits for its harness, loses none.
    this.claimedReports.set(sessionId, [...(this.claimedReports.get(sessionId) ?? []), ...items])
    for (const item of items) {
      if (item.quiet) continue
      this.append(sessionId, {
        type: 'agent-report',
        agentId: item.agentId,
        title: item.title,
        status: item.status
      })
    }
    return { items, text: items.map((item) => item.text).join('\n\n') }
  }

  /**
   * What a reader may take of its parked settles as it takes them (A R9-S6): a reader outside the Work fence takes a
   * settle from inside it, or one parked before the fence was kept whose source is not plain code here (a far thread, a
   * thread gone, a fenced one), as its state alone. The settle's id, its hold and whether it owes a wake stay as they
   * were; only its words go. Reports that are no thread's settle (a landing, a notice) are as they were.
   */
  private withinReach(sessionId: string, items: AgentReport[]): AgentReport[] {
    const reader = this.store.getSession(sessionId)
    if (!reader) return items
    // A reader inside the fence takes its own job's settles whole; another job's marked thread's, parked before the
    // one-job rule too, as its state alone (R2-S8).
    if (fencedSession(reader))
      return items.map((item) => {
        const source = item.settle ? this.store.getSession(item.agentId) : null
        if (!source || oneJob(reader, source)) return item
        return { ...item, text: statusOnlyReport({ id: item.agentId, status: item.status, ...(readsNow(this.scopeFacts(), reader, source) ? { name: source.title } : {}) }) }
      })
    return items.map((item) => {
      if (!item.settle || item.fenced === false) return item
      const source = item.fenced === undefined ? this.store.getSession(item.agentId) : null
      if (item.fenced === undefined && !(source ? fencedSession(source) : /^env_[^:]+:/.test(item.agentId))) return item
      // Parked as its state alone already, it was given the title this reader may have.
      return { ...item, text: statusOnlyReport({ id: item.agentId, status: item.status, ...(item.fenced ? { name: item.title } : {}) }) }
    })
  }

  /** Reports the harness refused (gone, mid-restart) go back to the front of the list for the next settle. */
  private parkReports(sessionId: string, items: AgentReport[]): void {
    // The master's rules the send carried stay owed on disk (masterRules.ts catchUp).
    this.masterRules.untold(sessionId)
    if (this.closed) return
    // Only what is still claimed: a send that failed has put its own back already.
    const claimed = this.claimedReports.get(sessionId) ?? []
    const back = items.filter((item) => claimed.includes(item))
    if (!back.length) return
    const noticed = this.noticeReports.get(sessionId)?.filter((item) => !back.includes(item))
    if (noticed?.length) this.noticeReports.set(sessionId, noticed)
    else this.noticeReports.delete(sessionId)
    const rest = claimed.filter((item) => !back.includes(item))
    if (rest.length) this.claimedReports.set(sessionId, rest)
    else this.claimedReports.delete(sessionId)
    const q = this.pendingReports.get(sessionId) ?? []
    q.unshift(...back)
    this.pendingReports.set(sessionId, q)
    this.saveParked(sessionId)
  }

  /** The send these claimed reports rode in went out: they, and no other send's, leave the disk. */
  private sentReports(sessionId: string, items: readonly AgentReport[]): void {
    // The master's rules the send carried were heard (masterRules.ts catchUp).
    this.masterRules.told(sessionId)
    const claimed = this.claimedReports.get(sessionId)
    if (!claimed || !items.length) return
    const rest = claimed.filter((item) => !items.includes(item))
    if (rest.length === claimed.length) return
    if (rest.length) this.claimedReports.set(sessionId, rest)
    else this.claimedReports.delete(sessionId)
    this.saveParked(sessionId)
  }

  /** The reports whose text sits in the notices just taken: the send that took the notices carries them, whichever it is. */
  private takeCarried(sessionId: string): AgentReport[] {
    const carried = this.noticeReports.get(sessionId) ?? []
    this.noticeReports.delete(sessionId)
    return carried
  }

  /** Reports claimed for a message of the person's: their text waits in the held notices, and they go with whichever send takes those. */
  private carryReports(sessionId: string): void {
    const reports = this.takeReports(sessionId)
    if (!reports.text) return
    this.holdNotice(sessionId, reports.text)
    this.noticeReports.set(sessionId, [...(this.noticeReports.get(sessionId) ?? []), ...reports.items])
  }

  /** What is parked for the thread and what a send in flight has claimed, as one row on disk. */
  private saveParked(sessionId: string): void {
    this.store.putParkedReports(sessionId, [...(this.claimedReports.get(sessionId) ?? []), ...(this.pendingReports.get(sessionId) ?? [])])
  }

  /** Gone, archived or being archived: only an act of his own brings it back to a turn (`revive`). */
  private shelved(sessionId: string): boolean {
    const row = this.row(sessionId)
    return !row || row.archived === true || this.archiving.has(sessionId)
  }

  /** On settle with nothing of the person's waiting: send every parked
   *  report to the harness in ONE turn (one agent-report row each), the
   *  held notices ahead of them — several children settling behind a busy
   *  parent used to cost a wake turn apiece. Returns whether reports took
   *  this settle. */
  private drainReports(sessionId: string, opts: { wake?: boolean; failed?: (err: unknown) => void; /** A line of this send's own, after the held lines and the reports: never held, parked or said later (wakeSettled). */ line?: string } = {}): boolean {
    if (this.closed) return false
    // Archived, being archived or gone: no line of the app's own starts a turn there, whoever sent it. What is parked
    // stays on disk for the turn his next message starts.
    if (this.shelved(sessionId)) return false
    if (this.isTreePaused(sessionId)) return false
    if (this.capHolds.has(sessionId)) return false
    // A master he stopped takes its reports with his next send alone (R2-S3).
    if (this.heldByStop(sessionId)) return false
    if (this.draining.has(sessionId)) return false
    if (!this.reportsDue(sessionId) && !opts.wake && !opts.line) return false
    // A thread the host is about to resume takes them in that one send; one whose night is spent, in the person's own message.
    if (this.resumer.holds(sessionId)) return false
    // No harness up, and its job's home cannot be asked: they stay parked and wake it once it can.
    if (!this.handles.has(sessionId) && !this.starting.has(sessionId) && this.jobWait(sessionId)) {
      if (this.reportsDue(sessionId)) this.wakeAfterJob(sessionId)
      return false
    }
    this.draining.add(sessionId)
    this.stopWatching.delete(sessionId)
    let taken: AgentReport[] = []
    // His Stop or Pause, or a hold, that lands while this waits on a harness ends it: read again after each wait,
    // before the boot and at both sends, and what was taken goes back on the parked list.
    const asked = this.haltsOf(sessionId)
    const standDown = (): void => {
      if (this.closed || this.shelved(sessionId) || this.haltsOf(sessionId) !== asked || this.isTreePaused(sessionId) || this.capHolds.has(sessionId) || this.resumer.holds(sessionId)) throw new DrainStood()
    }
    // Asked again by the driver right before the text enters the harness (`SendOpts.still`).
    const live = (): boolean => {
      try {
        standDown()
        return true
      } catch {
        return false
      }
    }
    void (async () => {
      await this.rebootIfStale(sessionId)
      standDown()
      let handle = await this.handleFor(sessionId)
      standDown()
      const { items, text } = this.takeReports(sessionId)
      taken = items
      this.notesStreaks.delete(sessionId)
      this.lastActivity.set(sessionId, Date.now())
      void this.armBaseline(sessionId)
      const held = this.takeNotices(sessionId)
      const notices = held.text
      // The notices may hold the text of reports claimed for a message of his: this send carries those too.
      taken = [...items, ...this.takeCarried(sessionId)]
      // A wake for Away with nothing held (a harness just spawned with the block in its prompt) still says it.
      const body = [notices, text, opts.line].filter(Boolean).join('\n\n') || (opts.wake ? awayBlock(true, this.isMaster(sessionId), this.quietAway(sessionId)) : '')
      // A wake writes no user row and carries no record: a silence on it sends nothing again.
      try {
        await handle.send(body, undefined, { still: live })
      } catch (err) {
        if (this.closed) return
        // The handle's harness is gone (a dead watching master): a fresh one
        // takes the reports, as send() does for a person's message.
        if (!(err instanceof Error && err.message.includes('harness gone'))) throw err
        standDown()
        await this.dropHandle(sessionId)
        standDown()
        handle = await this.handleFor(sessionId)
        standDown()
        await handle.send(body, undefined, { still: live })
      }
      this.sentReports(sessionId, taken)
      held.heard()
    })()
      .catch((err: unknown) => {
        this.parkReports(sessionId, taken)
        // Not woken: its next turn catches up.
        if (opts.wake) this.awayToldAs.delete(sessionId)
        // Held back or stopped is no failure: the report goes with the next turn.
        if (!this.closed && !(err instanceof DrainStood) && !(err instanceof BootStopped)) opts.failed?.(err)
      })
      .finally(() => this.draining.delete(sessionId))
    return true
  }

  /** On a settle: send the next queued message, one per settle, with the
   *  reports parked meanwhile riding ahead of it in the same send (their
   *  rows land first, the user row last; send() puts the held notices
   *  ahead of everything), so the person's text is never behind a wake
   *  turn of the app's own. */
  private drainQueue(sessionId: string): void {
    if (this.closed) return
    // Gone, archived or being archived: nothing it holds starts a turn (a send would bring it back), whatever let go
    // of the queue (a Stop's late receipt, a settle).
    if (this.shelved(sessionId) || this.tornDown(sessionId)) return
    // Nothing goes on its own while anything holds the queue (`queueHold`). A release's claim notes the look it held back.
    const hold = this.queueHold(sessionId)
    if (hold === 'release') this.handing.get(sessionId)!.missed = true
    if (hold) return
    const q = this.queues.get(sessionId)
    if (!q?.length) return
    const item = q.shift()!
    this.keptQueues.delete(sessionId)
    // The release owns it through preparation; it leaves the saved queue only at its handoff.
    const release = this.handOff(sessionId, item)
    this.draining.add(sessionId)
    const command = isQueuedCommand(item)
    if (command) this.compactions.add(sessionId)
    // A /compact goes alone: the parked reports stay parked for the message after it. So does the watchdog's retry,
    // sent as it was handed: a report due since stays on the list for the settle after it (drainSettled).
    const reports = command || (item as QueuedSendOpts).prepared ? { items: [], text: '' } : this.takeReports(sessionId)
    if (reports.text) {
      this.holdNotice(sessionId, reports.text)
      this.noticeReports.set(sessionId, [...(this.noticeReports.get(sessionId) ?? []), ...reports.items])
    }
    // A queued message released after the pass finished IS the next pass —
    // the same stamp the board's pass button sends. Without it, send()
    // stamps newPass:false and the message glues onto the finished round.
    const meta = this.store.getSession(sessionId)
    const tally = this.tasksOf(sessionId)
    const newPass =
      !!meta &&
      !meta.parentId &&
      (meta.threadType === 'implementation' || meta.threadType === 'orchestration') &&
      !!tally &&
      tally.done === tally.total &&
      // A question opens no pass: it is answered, and nothing is started.
      !asksQuestion(item.text, item.ask)
    // Every release carries his halt count to the driver's dispatch with the release's own check, as one `still`: a
    // Stop or Pause before it, the boot's included, ends this release (sendTurn's stand-down). A retry keeps the count
    // it was queued with.
    const haltsAt = (item as QueuedSendOpts).haltsAt ?? this.haltsOf(sessionId)
    void this.send(sessionId, item.text, { ...item, ...(newPass ? { newPass: true } : {}), released: true, ...release.opts, haltsAt })
      .then(release.done, (err: unknown) => {
        if (this.closed) return
        this.parkReports(sessionId, reports.items)
        // A compaction the harness refused is said, never retried: the message behind it goes next.
        if (command) {
          release.done()
          this.compactions.delete(sessionId)
          this.append(sessionId, { type: 'error', message: `compaction did not start: ${err instanceof Error ? err.message : String(err)}` })
          // The row is settled, so the message behind it, queued now or later, goes.
          if (isWorking(this.row(sessionId)?.status)) this.append(sessionId, { type: 'status', status: 'idle' })
          setTimeout(() => this.drainQueue(sessionId), 0)
          return
        }
        // Anything else goes back as the release's one copy, the reason on the row (a refused start, a refused setup).
        release.back(err)
      })
      .finally(() => {
        this.draining.delete(sessionId)
        // A release that ended at rest with nothing queued (a command that opens no turn): what it owes goes now (R4-S5).
        this.owedAtRest(sessionId)
      })
  }

  /** A child's status moved: its non-root parent and its master read it in
   *  their `background` (notifyMeta already pushed the root). */
  private notifyWaiters(child: SessionMeta): void {
    const parent = child.parentId ? this.row(child.parentId) : null
    if (parent?.parentId) this.notifyMeta(parent)
    const master = !child.parentId && child.masterId ? this.row(child.masterId) : null
    if (master) this.notifyMeta(master)
  }

  /** What a thread waits on in the background: its own tasks, its live
   *  subagents, a pinned master's local batch, the watching stretch. Null
   *  when there is nothing and the thread is not watching. */
  private backgroundOf(session: SessionMeta, index: SessionIndex): BackgroundWork | null {
    const now = Date.now()
    const listed = this.watching.get(session.id) ?? []
    // The open turn's commands old enough to be rows, unless the harness already lists the call as a task (a steer moved it).
    // A turn waiting on his approval is still open: a command running beside the call it asks about stays listed.
    const live = session.status === 'running' || session.status === 'starting' || session.status === 'waiting'
    const calls = live ? this.runsInFlight.items(session.id, now).filter((c) => !listed.some((t) => t.callId === c.callId)) : []
    const tasks = [...listed, ...calls].map((t) => {
      // A task that was this call a moment ago began when the call did: one item, one age, across the move.
      const begun = t.foreground || !t.callId ? t.startedAt : Math.min(t.startedAt, this.callStarts.get(t.callId) ?? t.startedAt)
      const seen = this.runLifeOf?.(session.id, t) ?? null
      return { ...t, startedAt: begun, ...(seen?.sources?.length ? { sources: seen.sources } : {}), ...(seen?.opens ? { opens: seen.opens } : {}), ...(seen?.life ? { life: seen.life } : {}) }
    })
    for (const c of calls) if (c.callId) this.callStarts.set(c.callId, c.startedAt)
    if (this.callStarts.size > 256) this.callStarts.delete(this.callStarts.keys().next().value as string)
    // What ended keeps the places its output is read from: a log its command named outlives it.
    const ended = this.endedRuns.list(session.id, now).map((t) => {
      const seen = this.runLifeOf?.(session.id, t)
      return seen?.sources?.length ? { ...t, sources: seen.sources, ...(seen.opens ? { opens: seen.opens } : {}) } : t
    })
    const agents = (index.byParent.get(session.id) ?? [])
      .filter((c) => !c.archived && LIVE_STATUSES.has(c.status))
      .map((c) => c.id)
    let batch: BackgroundWork['batch'] = null
    if (session.isMaster && !session.parentId) {
      const kids = (index.byMaster.get(session.id) ?? []).filter((c) => !c.archived)
      if (kids.length) {
        const out = kids.filter((c) => LIVE_STATUSES.has(c.status) || c.status === 'queued' || c.status === 'paused')
        // Of the pass now on, not of every thread the batch ever had (batchPass.ts): "Waiting on 3 of 5 threads"
        // beside 52 done yesterday. With nothing out there is no pass, and the count is the batch's whole.
        const pass = out.length ? passOf(kids.map((c) => passThread(c)), this.passFloor?.(session.id)) : null
        batch = { out: out.length, total: pass?.total || kids.length }
      }
    }
    const watching = session.status === 'watching'
    if (!watching && !tasks.length && !agents.length && !batch && !ended.length) return null
    return { tasks, agents, batch, watchingSince: watching ? (this.watchingSince.get(session.id) ?? null) : null, ...(ended.length ? { ended } : {}) }
  }

  /** When each open command began, by call id: a task the harness lists for the same call later keeps that start. */
  private readonly callStarts = new Map<string, number>()

  /** Everything the tab strip needs that isn't in the stored row: what the
   *  thread is doing, and how far through its task list it is. */
  private decorate(session: SessionMeta, index: SessionIndex = this.indexOf(), trees?: Map<string, RootTreeSummary>): SessionMeta {
    const act = this.activities.get(session.id)
    let root = session
    for (let hops = 0; root.parentId && hops < 20; hops++) {
      const parent = index.byId.get(root.parentId)
      if (!parent) break
      root = parent
    }
    // A list decorating a family of fifty summarises its tree once, not fifty times.
    let tree = trees?.get(root.id)
    if (!tree) {
      tree = summarizeRootTree(root, index.byParent, (id) => {
        const meta = index.byId.get(id)
        return !!meta && this.canContinueError(meta)
      })
      trees?.set(root.id, tree)
    }
    const background = this.backgroundOf(session, index)
    const awaiting = this.awaiting.get(session.id)
    const serverAsks = (!session.parentId && this.asksElsewhere?.(session.id)) || undefined
    const decorated: SessionMeta = {
      ...session,
      ...(awaiting?.size ? { awaiting: [...awaiting.keys()] } : {}),
      background,
      lastEventAt: this.lastActivity.get(session.id) ?? null,
      ...this.statusWordsOf(session, background, act?.text ?? null, awaiting, (id) => index.byId.get(id)?.title),
      activityKind: act?.kind ?? null,
      tasks: this.tasksOf(session.id),
      goal: this.goalOf(session.id),
      context: this.liveContexts.get(session.id) ?? null,
      canContinue: this.canContinueError(session),
      failure: this.folds.get(session.id)?.failure ?? null,
      treeCanContinue: tree.canContinueError,
      agentAsks: session.parentId ? undefined : tree.agentAsks || serverAsks,
      ...(serverAsks ? { serverAsks } : {}),
      // A host resume on its way is live work too: no row says running before its text is in.
      treeHasLiveWork: tree.hasLiveWork || this.nudgingUnder(root.id),
      ...(this.landingProbe?.(session.id) ? { landing: true } : {}),
      treeHasPaused: tree.hasPaused,
      treeFrozenActiveElapsed: tree.frozenActiveElapsed,
      ...(session.masterId && !session.parentId && this.isUnreported(session.id) ? { unreported: true } : {})
    }
    if (!carriesJob(session)) return decorated
    // A subagent's record, as ids and kinds (work/working.ts); absent when it keeps none.
    if (session.parentId) {
      const working = this.workingOf?.(session) ?? null
      return working ? { ...decorated, working } : decorated
    }
    // The outcome line of a root that carries a job, read from what it is decorated with (work/threads/record.ts); any other meta is as it was.
    return this.workOutcomeOf ? { ...decorated, workOutcome: this.workOutcomeOf(decorated) } : decorated
  }

  /** Whether a root waits for his press outside its own rows: an act on a server (servers/asks.ts). */
  asksElsewhere: ((rootId: string) => boolean) | null = null
  /** A Work root's outcome line from its decorated meta; set by Work (work/threads/record.ts). */
  workOutcomeOf: ((session: SessionMeta) => ThreadOutcome | null) | null = null
  /** A Work subagent's record for its row; set by Work (work/working.ts). */
  workingOf: ((session: SessionMeta) => WorkingOn | null) | null = null

  /** A watching master's line is its batch's (`batchReason`): a step that starts or a child that blocks says it again
   *  at once, with no turn of the master's to carry it. */
  followBatches(engine: { onChange(listener: (state: { masterId: string }) => void): () => void }): () => void {
    // The line last said for each master: a change that leaves it (a log line, a count) says nothing again.
    const said = new Map<string, string>()
    return engine.onChange((state) => {
      const meta = this.indexOf().byId.get(state.masterId)
      if (meta?.status !== 'watching') return void said.delete(state.masterId)
      const reason = this.batchReason(meta)
      const key = reason ? `${reason.line}\n${reason.since ?? ''}` : ''
      if (said.get(state.masterId) === key) return
      said.set(state.masterId, key)
      this.refreshOwnMeta([state.masterId])
    })
  }

  /** Says these threads' metas again: what Work folds into them changed (an Outbox item, a Result). Unknown ids are skipped. */
  refreshMeta(ids: Iterable<string>): void {
    const index = this.indexOf()
    for (const id of ids) {
      const meta = index.byId.get(id)
      if (meta) this.notifyMeta(meta, 'work')
    }
  }

  /** Says these threads' own metas again, and no root's or parent's: what Work keeps on a subagent's row changed (work/working.ts), one frame for that row. Unknown ids are skipped. */
  refreshOwnMeta(ids: Iterable<string>): void {
    if (this.closed) return
    const index = this.indexOf()
    for (const id of ids) {
      const meta = index.byId.get(id)
      if (!meta) continue
      const session = this.carryRead(meta)
      if (this.deferredMeta) {
        this.deferredMeta.set(session.id, session)
        continue
      }
      const decorated = this.decorate(session, index)
      this.emitMeta(decorated, 'work')
    }
  }

  /** A row's status line both ways: `statusDetail`, what its word is about
   *  as the row draws it, and `activity`, the legacy string old readers take
   *  (statusWords.ts). Watching: the batch's reason or what it watches;
   *  queued: why it waits; working: a tool call held before it runs, else
   *  the agents a wait_for_agent holds it on, else what it does, or the
   *  provider wait. Agents read by title. */
  private statusWordsOf(
    session: SessionMeta,
    background: BackgroundWork | null,
    act: string | null,
    awaiting?: Map<string, number>,
    titleOf?: AgentTitleOf
  ): Pick<SessionMeta, 'activity' | 'statusDetail' | 'busyWith'> {
    if (session.status === 'watching') {
      const reason = this.batchReason(session)
      if (reason) return { activity: reason.line, statusDetail: reason.detail, busyWith: { line: reason.detail, ...(reason.since ? { since: reason.since } : {}) } }
      // What it runs or waits on, as one line with its lead ("Running the whole suite", "Waiting on Review the
      // payment flow"): a current reader draws it with no state word before it; `statusDetail` and `activity`
      // keep the subject alone for a reader that still says "Watching" in front.
      return { activity: watchLine(background, titleOf), statusDetail: watchSubject(background, titleOf), busyWith: busyLine(background, titleOf) }
    }
    if (session.status === 'queued') {
      const line = this.queuedLines.get(session.id)
      return { activity: line?.line ?? 'Queued', statusDetail: line?.detail ?? null }
    }
    // A request out at the provider past the threshold, with nothing finer known
    // (Thinking, or the driver's own provider word): say so with its seconds.
    // A steer the model has not read yet is behind whatever the turn does
    // (the CLI reads it at its next request): "Running the gate, then your
    // message", never a wait of its own.
    const live = session.status === 'running' || session.status === 'starting'
    const held = live && this.steerUnread(session.id)
    const hold = live ? this.toolHoldLine(session.id) : undefined
    if (hold) {
      const said = held ? thenYourMessage(hold) : hold
      return { activity: said, statusDetail: said }
    }
    // A landing in flight says its stage; a wait on agents names the first; each with when it began.
    const landing = live ? this.landings.get(session.id) : undefined
    if (landing) {
      const said = held ? thenYourMessage(landing.line) : landing.line
      return { activity: said, statusDetail: said, busyWith: { line: said, since: landing.since } }
    }
    // Its wait has its answer and the thread waits for the slot it gave up (holdWait): the queue's own words.
    if (live && this.waitsForSlot(session.id)) {
      const line = held ? thenYourMessage(SLOT_WAIT_WORDS) : SLOT_WAIT_WORDS
      return { activity: line, statusDetail: line, busyWith: { line } }
    }
    if (live && awaiting?.size) {
      // How many of them have not started, from the rows the scheduler reads.
      const rows = this.indexOf().byId
      const queued = [...awaiting.keys()].filter((id) => rows.get(id)?.status === 'queued').length
      const line = waitingOnLine([...awaiting.keys()], titleOf, queued)
      const said = held ? thenYourMessage(line) : line
      const since = this.awaitSince.get(session.id)?.since
      return { activity: said, statusDetail: said, busyWith: { line: said, ...(since ? { since } : {}) } }
    }
    // The model's own sleep: a wait by design, with its end (`until`), so nothing reads it as quiet or stuck.
    const sleep = live ? this.phases.get(session.id) : undefined
    if (sleep?.phase === 'sleeping') {
      const line = phaseLine(sleep) ?? 'Waiting'
      const said = held ? thenYourMessage(line) : line
      const since = sleep.at
      return { activity: said, statusDetail: said, busyWith: { line: said, ...(since ? { since, ...(sleep.sleepMs ? { until: since + sleep.sleepMs } : {}) } : {}) } }
    }
    // A command the open turn has waited on past its floor: the line it already has, and when the command began;
    // one that never started says so in place of what it would run.
    const run = live ? headItem((background?.tasks ?? []).filter((t) => t.foreground).map((t) => ({ ...t, quietSince: t.life?.quietSince, notStarted: t.life?.notStarted }))) : null
    if (run) {
      const life = background?.tasks.find((t) => t.id === run.id)?.life
      const { lead, about } = runPhrase(run.label)
      const line = life?.notStarted ? notStartedLine(run.label) : `${lead} ${cutAtWord(about, BUSY_LINE_MAX - lead.length - 1)}`
      const said = held ? thenYourMessage(line) : line
      return { activity: said, statusDetail: said, busyWith: { line: said, ...itemTimes(run, life) } }
    }
    const text = live && (!act || act === 'Thinking' || act === WAITING_PROVIDER_LINE) ? (this.providerWaitLine(session.id) ?? act) : act
    const said = held && text ? thenYourMessage(text) : text
    return { activity: said, statusDetail: live ? said : null }
  }

  /** A steer sent into the thread's open turn that the model has not read:
   *  at `sent`, and its turn still open (a settle marks it for the next
   *  turn, which carries it in). */
  private steerUnread(sessionId: string): boolean {
    for (const s of this.steers.get(sessionId)?.values() ?? []) if (s.state === 'sent' && !s.fallback) return true
    return false
  }

  /** Set during an account refresh pass: metas wait here and go out once
   *  the pass is written (latest per session). */
  private deferredMeta: Map<string, SessionMeta> | null = null

  /** `producer` names the code that pushed, for the stall log's `pushes=`
   *  breakdown: `status` by default, `accounts` for a pass over the picks. */
  private notifyMeta(session: SessionMeta, producer = 'status'): void {
    if (this.closed) return
    session = this.carryRead(session)
    if (this.deferredMeta) {
      this.deferredMeta.set(session.id, session)
      return
    }
    const index = this.indexOf()
    const decorated = this.decorate(session, index)
    this.emitMeta(decorated, producer)
    if (session.parentId) {
      const root = index.byId.get(this.rootSessionOf(session.id))
      if (root) {
        const decoratedRoot = this.decorate(root, index)
        this.emitMeta(decoratedRoot, producer)
      }
      // A parent below the root waiting on this child says it by title: a new title re-words it.
      const parent = root?.id === session.parentId ? null : index.byId.get(session.parentId)
      if (parent && this.awaiting.get(parent.id)?.has(session.id)) {
        const decoratedParent = this.decorate(parent, index)
        this.emitMeta(decoratedParent, producer)
      }
    } else if (session.masterId && this.awaiting.get(session.masterId)?.has(session.id) && this.queuedMoved(session.masterId)) {
      // A master waiting on this batch thread counts the ones still queued: pushed when that count moves, never on
      // every change of a batch thread at work.
      const master = index.byId.get(session.masterId)
      if (master) {
        const decoratedMaster = this.decorate(master, index)
        for (const l of this.metaListeners) l(decoratedMaster, producer)
      }
    }
  }

  /** Stop the registry before its store closes; late callbacks do nothing. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.pendingTitles.clear()
    for (const retry of this.farRetries.values()) clearTimeout(retry.timer)
    this.farRetries.clear()
    this.resumer.close()
    if (this.limitStamps) clearInterval(this.limitStamps)
    if (this.jobReportsTimer) clearTimeout(this.jobReportsTimer)
    this.limitStamps = null
    this.limited.clear()
    if (this.providerTicker) clearInterval(this.providerTicker)
    this.providerTicker = null
    await this.disposeAll()
  }

  /** Put down every harness, keeping the registry usable for later sends. */
  async disposeAll(): Promise<void> {
    this.proofRunning.clear()
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    if (this.livenessTimer) clearInterval(this.livenessTimer)
    this.scheduler.dispose()
    for (const timer of this.capHolds.values()) if (timer) clearTimeout(timer)
    this.capHolds.clear()
    this.flushFolds()
    for (const id of [...this.pendingApprovals.keys()]) this.denyPendingApprovals(id)
    for (const id of [...this.heldQuestions.keys()]) this.dropHeldQuestions(id)
    await Promise.allSettled([...this.handles.values()].map((h) => h.dispose()))
    this.handles.clear()
    // The rows the harnesses wrote on their way out.
    this.flushFolds()
    // The harnesses took their calls with them.
    this.runsInFlight.clear()
    this.callTasks.clear()
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
