import { maskGuestAddresses } from '@shared/work/guestChip'
import type { EventsPage } from '@shared/wire'
import type { EventWindow, RemoteEventRead } from './wire'
import { nanoid } from 'nanoid'
import { sweepThreadAttachments } from './attachmentUploads'
import { attachmentDir } from './attachmentDir'
import { ThreadNotes } from './threadNotes'
import { emptyNotes, NOTES_STREAK_LIMIT, statusChange, withStateLine } from '@shared/notes'
import type { SummarySpan } from './statusSummary'
import { fitLine, STATUS_MAX_CHARS } from '@shared/contract-batch'
import { addonTitle } from '@shared/addonNames'
import { contextThrashRow, isThrashing, recentCompactions } from '@shared/contextThrash'
import { isStopEcho, steersToAnswer, type HeldSteer } from './stopSteer'
import { isCompactCommand } from '@shared/compactCommand'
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
  wrapSteer
} from './notesPrompts'
import { wrapThreadWord, type WordFrom } from '@shared/threadWord'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { CreateSessionParams, SuccessorPickSchema, type CreateSessionInput } from '@shared/contract'
import { COMPACTING_WORDS, providerWaitWords, retryWords, thenYourMessage } from '@shared/statusWords'
import { computerActivity } from '@shared/computer/words'
import type { SessionBatchResult } from '@shared/contract'
import { batchChildIds, QUEUE_LEFT_BEHIND, runSessionBatch, type SessionBatchAction } from './sessionBatch'
import { ThreadScheduler, type QueuedLine } from './scheduler'
import { CallsInFlight, STEER_MOVE_FLOOR_MS } from './steerMove'
import { EndedRuns, RunsInFlight, detached } from './runItems'
import type { Admission } from './admission'
import type { AwayService } from './away'
import { AWAY_KINDS, askDeciderOf, awayKindOfSession, awayVerdict, decideAsk, type AskDecider, type AwayKind } from '@shared/away'
import { AWAY_APPROVAL_REPLY, AWAY_MECHANICS, AWAY_QUESTION_REPLY, MESSAGE_QUESTION_REPLY, UNASKED_QUESTION_REPLY, awayBlock } from './awayPrompts'
import { decidedLine, recommendedOf } from '@shared/questions'
import { approvalLine } from '@shared/approvalLine'
import { CATALOG, clampReasoning, modelInfo, resolveModel, supportsContext1m, visibleModels, type ProviderId } from '@shared/catalog'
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
import { type AgentTitleOf, BUSY_LINE_MAX, busyLine, cutAtWord, itemTimes, waitingOnLine, watchSubject } from '@shared/watch'
import { headItem, runPhrase } from '@shared/runWords'
import type { ThreadOutcome } from '@shared/work/threadRecord'
import type { WorkingOn } from '@shared/work/working'
import { blockedDetail, blockedWords } from '@shared/batchWords'
import { classifyFailure, type GatewayRefusal, NO_META_KEY_MESSAGE } from './failureKind'
import { LimitResumer, RESUME_TICK_MS, type ResumerHost } from './limitResume'
import { FABLE_FALLBACK_MODEL, gaveUpWords, isFableModel, resumedWords, resumeReason, stopWhyOf } from '@shared/limitResume'
import { RESUMED_ON_OPUS_WORDS } from '@shared/limitStrip'
import { DEFAULT_LIMIT_SETTINGS, type LimitSettings } from '@shared/contract-limits'
import {
  LIVE_STATUSES,
  foldContinuableError,
  foldFailure,
  foldGoal,
  summarizeRootTree,
  type GoalState,
  type RootTreeSummary
} from '@shared/session-lifecycle'
import { isAccountProvider, isHeldProvider, pickedProviderOf, routedProviderOf, type AccountPins, type AccountProvider, type AccountRoute } from '@shared/accounts'
import { resolvePin, type ResolvedPin, type RouteOptions } from './accountRouting'
import type { AwayNotice, EndedTask, LimitWindow, LinkFrom, PreambleStamp, RunLife, UserTextBy } from '@shared/events'
import { writtenByOwner } from '@shared/events'
import type { UsageWindow } from 'aliax-core'
import { foldEvent, foldLog, newFoldState, reviveTodo, serializeTodo, toFoldRow } from './folds'
import { FOLD_VERSION, UNARCHIVE_CHUNK, type FoldRow, type ResumeAfterBootRow } from './db'

/** How a harness words a 401 the gateway could not route around (codex: "workspace routing discovery unauthorized (401)"). */
const UNAUTHORIZED_WORDING = /unauthorized|\(401\)/i
/** A user row no caller claimed: the app wrote it (events.ts UserTextBySchema). */
const APP_WROTE: UserTextBy = { kind: 'app' }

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
export const CONTINUE_AFTER_COMPACT = 'the conversation outgrowing its context window; it has just been compacted to make room'

/** How long a delta-only stream may run before its fold watermark lands. */
const FOLD_LAND_MS = 2_000
/** The account provider whose picture says when a thread's limit lifts. */
const limitProviderOf = (meta: Pick<SessionMeta, 'provider' | 'model'>): AccountProvider | null => pickedProviderOf(meta.provider, meta.model)
const isDelta = (event: AgentEvent): boolean =>
  (event.type === 'assistant-text' || event.type === 'thinking') && event.delta
import {
  WORKSPACE_NAME_MAX,
  type ProjectCleanup,
  type ProjectMeta,
  type ProjectMode,
  type ThreadType,
  type WorkspaceMeta
} from '@shared/domain'
import { BUILT_IN_DRIVERS } from './drivers'
import { touchWarm } from './drivers/warm'
import { generateTitle } from './drivers/title'
import type { ApprovalRequest, DriverHandle, RunSignal } from './drivers/types'
import type { Store } from './db'
import { foldWorkspaces, stripWorkspaceTrailingSlashes, workspacePathKey } from './workspaceFold'
import { checkpointCwd } from './checkpoint'
import type { CheckpointTurns } from './checkpointTurns'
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
import { gitConfigMtime, githubRepoFromRemote, originRemoteUrl } from './gitRemote'
import { stopProjectLsp } from './lsp'
import { explicitModels, parseRules, tidyThreadRules, type OrchestrationRules, type ThreadRules } from '@shared/rules'
import { masterEditNotice, patchStanding, sameStanding, type AskSetting, type EffectiveRules, type StandingPatch } from '@shared/standingRules'
import { DEFAULT_THREAD_DEFAULTS, newThreadPermission, parseDefaults, type StartOn, type ThreadDefaults } from '@shared/defaults'
import type { DesignSystem } from '@shared/designSystem'
import type { PlanSettings } from '@shared/plans'
import {
  completePlan,
  getPlanSettings,
  implementPlan,
  isPlanSettle,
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
import { CITE_CLAIM_MAX, type CiteSourceArgs } from '@shared/research'
import { isProjectPlanPath, projectPlanPathFor } from '@shared/projectPlan'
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
import { computerMechanicsFor } from './apptools'
import { batchMembershipOf, chatPinsItself, isMasterSession, linkWorktreeFor, masterDeclinedKey, masterMechanicsFor, masterPinNotice, notifyParentOfSettle, prototypeLooksLines, settleTargets } from './orchestration'
import { batches } from './batch'
import { HANDOVER_PREFIX, SUCCESSOR_PREFIX, successorAtFirst, successorCreate, type SuccessorDeps } from './masterSuccessor'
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
  threadDigestTail,
  removeMirror,
  scheduleMirror,
  seedJournal,
  writeDigestFile,
  writeThreadDigest
} from './mirror'
import type { ForeignThreadRead } from './crossHostAgents'
import { removePages } from './htmlRender'
import { composePreambled, decidePreamble, normalizePreamble } from './projectPreamble'
import { MasterRules } from './masterRules'
import { fencedSession, sessionScopeOf, workspaceKindOf, type ContextChip } from '@shared/work'
import { notLinkedWords, unaskedWords } from './work/links/rule'
import { batchMayHold, checkLinked, hostOf, linkedWorkspaceName, marked, sideOf, notWorkTypeWords, stampScope, WORK_CHATS_FOLDER, WORK_OFF, WORK_THREAD_TYPES, workEnabled, workFoldersRoot, workHomeOfSession, workPlanRefusal, workProviderRefusal, WorkRefused, type ScopeFacts } from './work/scope'
import { composeWorkPreambled, linkPreambleHead, WORK_OWNER_NAME_SETTING, workPreamble } from './work/preamble'
import {
  newProjectLinkId,
  newWorkspaceLinkId,
  pairable,
  type CatalogLinkArgs,
  type ProjectLinkFacts,
  type ProjectSettingsBundle
} from '@shared/projectLinks'

import { THREAD_TITLES, isPlaceholderTitle as isPlaceholderTitleText } from '@shared/placeholderTitles'
import { looksRowKey } from '@shared/looks'
import { titleSeed } from '@shared/titleSeed'
import { quietMaster, quietWatchSettle, TURN_EDGE, turnByFromLog, turnByOf, type TurnBy } from './quietWakes'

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
type RemovedListener = (sessionIds: string[]) => void
/** Whose tool hold a line is: a computer step's (computer/rpc.ts) or a Work call's wait (work/waiting.ts). */
export type ToolHoldSlot = 'computer' | 'work'
type MovedListener = (rootId: string, sessionIds: string[], to: string) => void
type QueueListener = (sessionId: string, items: QueuedMessage[]) => void

/** Options a queued message carries to its eventual send. */
interface QueuedSendOpts {
  provider?: ProviderId
  model?: string
  reasoning?: SessionMeta['reasoning']
  attachments?: Attachment[]
  newPass?: boolean
  /** A retry of a message whose user row is already on the transcript (the
   *  harness refused it); `first` is whether it opened the thread. */
  echoed?: { first: boolean }
  /** Into the live turn now (the composer's Steer), whatever the thread;
   *  a master steers without it. Never stored on the queued item. */
  steer?: boolean
  /** A person's steer: the id its `steer` rows name (the user row carries it). */
  steerId?: string
  /** Sent as a question (the composer's Ask): the row carries it and the harness reads it wrapped (wrapAsk). */
  ask?: boolean
  /** Who wrote the message; the user row carries it (events.ts UserTextBySchema). Absent: the app. */
  by?: UserTextBy
}

/** A message into a thread's open turn, as a wait_for_agent there hears it: its words, whether it was sent as a question,
 *  and whose it is when a thread wrote it (its master, the thread that started it); absent, the person's. */
export type SteerHeard = { text: string; ask: boolean; from?: WordFrom['kind'] }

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
  /** Parked without a wake (a quiet watch settle, quietWakes.ts): it rides the reader's next turn, whatever starts it. */
  held?: boolean
}

/** Dispose idle harness handles after this long; resume restores them. */
const IDLE_DISPOSE_MS = 10 * 60 * 1000
/** An idle harness holds its slot this long before a queued thread may take it (reclaimIdle). */
const RECLAIM_GRACE_MS = 3000
/** How long a running thread may stand with no harness behind it before it reads stopped. */
export const HARNESS_GONE_GRACE_MS = 20_000
const HARNESS_GONE_SWEEP_MS = 5_000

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
  /** The most access the asker may give the thread (`newThreadPermission`): a paired key without approve. */
  ceiling?: SessionMeta['permission']
  /** A thread of another host started this one across a workspace link (remote/crossHostThreads.ts, which checked the link): the stamp its row carries. */
  linkFrom?: LinkFrom
  /** Who wrote the first message; its user row carries it (events.ts UserTextBySchema). Absent: the app. */
  by?: UserTextBy
  /** Run once the thread exists and before its message (a window's folded steps, createSteps.ts). A failure stops the
   *  message and keeps the thread, as the window's own step between its create and its send left it. */
  before?: (created: SessionMeta) => Promise<void>
}

// ── thread references (send)─────────────────────────────────────────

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

/**
 * A reference to a thread on another host: its digest (read there) lands in
 * the same `.temp-code/refs/<id>.md` a local reference gets, or inline for a
 * projectless session; a host out of reach leaves one line saying so.
 */
export async function foreignReference(text: string, tokens: string[], name: string, read: ForeignThreadRead, cwd: string | null): Promise<string> {
  if (!read.ok) return replaceTokens(text, tokens, `thread "${name}" on ${read.hostName} is unreachable (${read.why})`)
  let digest = read.digest
  if (digest.length > INLINE_DIGEST_MAX_CHARS) digest = `_[earlier turns trimmed]_\n\n…${digest.slice(-INLINE_DIGEST_MAX_CHARS)}`
  if (!cwd) return inlineReference(text, tokens, read.title, digest, read.hostName)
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

/** The words of a turn's phase before its first content (events.ts `phase`). A Work thread names no CLI (`work`). */
export function phaseLine(event: Extract<AgentEvent, { type: 'phase' }>, work = false): string | null {
  switch (event.phase) {
    case 'cli-starting':
      return work ? 'Starting' : 'Starting the CLI'
    case 'initializing':
      return 'Initializing'
    case 'waiting-provider':
      return WAITING_PROVIDER_LINE
    case 'retrying': {
      const r = event.retry
      if (!r) return 'Retrying'
      if (r.reason?.startsWith('of ')) return retryWords({ why: 'reconnecting', attempt: r.attempt, of: r.reason.slice(3).trim() })
      const why = r.reason === 'HTTP 429' ? 'rate-limited' : r.reason === 'HTTP 529' || r.reason === 'HTTP 503' ? 'overloaded' : 'retrying'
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
  plan_complete: { text: 'Completing the plan', kind: 'think' },
  merge_branch: { text: 'Landing the branch', kind: 'edit' },
  report_findings: { text: 'Reporting findings', kind: 'think' },
  ReportFindings: { text: 'Reporting findings', kind: 'think' },
  batch_rules: { text: 'Setting batch rules', kind: 'think' },
  batch_gate: { text: 'Running the gate', kind: 'edit' },
  deploy_watch: { text: 'Watching the deploy', kind: 'investigate' },
  adopt_thread: { text: 'Adding a thread', kind: 'think' },
  archive_threads: { text: 'Archiving threads', kind: 'think' },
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
/** How far back the flip to away looks for cards still waiting (Store.unresolvedRequests). */
const AWAY_SWEEP_ROWS = 400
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

/** `owner/name` of a checkout's github.com origin, or null (no spawn). */
async function githubRepoOf(path: string): Promise<string | null> {
  const url = await originRemoteUrl(path)
  return url ? githubRepoFromRemote(url) : null
}

/** Which status moves wake a dormant parent with a report (orchestration.ts
 *  notifyParentOfSettle): a turn ending (idle, error, waiting, watching —
 *  the reply is complete, background work keeps the thread alive — or
 *  stopped, the harness gone), and a watching thread erroring, stopping or
 *  asking something. watching → idle is the work finishing, not a settle. */
export function isSettleReport(from: SessionMeta['status'] | undefined, to: SessionMeta['status']): boolean {
  if (from === 'running') return to === 'idle' || to === 'error' || to === 'waiting' || to === 'watching' || to === 'stopped'
  if (from === 'watching') return to === 'error' || to === 'waiting' || to === 'stopped'
  return false
}

/** What a thread reads when the host restarted while its turn was over and it waited on its own background
 *  commands: they are gone, by name, and nothing of them will wake it. At most three are named. */
export function lostWatchNudge(lost: readonly string[], when: string | null): string {
  const named = lost.slice(0, 3).map((l) => `"${l.length > 120 ? `${l.slice(0, 119)}…` : l}"`)
  const more = lost.length - named.length
  const what = `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
  const at = when ? ` at ${when}` : ''
  return `<host-restarted>\nThe host restarted${at} while you were waiting on background work: ${what}. That work died with the restart, and nothing of it will wake you. Look at what it left (its log, its output files), start again what is still needed, and carry on from there. Do not restart completed work. If nothing is left to do, say so in one short line.\n</host-restarted>`
}

/** A request at the provider this long with nothing back reads "Waiting for the provider" on the row. */
export const PROVIDER_WAIT_MS = 15_000
/** A turn at work: the only rows the provider wait is said on. */
const isWorking = (status: SessionMeta['status'] | undefined): boolean => status === 'running' || status === 'starting'

/** The part of a thread's tune its harness's prompt is built from: a change here boots the harness again; a master's standing rules never do. */
const promptPart = (t: ThreadRules | null | undefined): string => JSON.stringify([t?.conduct ?? {}, t?.instructions?.trim() ?? ''])
/** At most one focus boot per thread in this window (focusBoot), kept on the host so a reload or a second window cannot double it. */
export const FOCUS_BOOT_EVERY_MS = 30_000
/** Every foreign thread reference of one send resolves inside this, together. */
export const FOREIGN_REFS_BUDGET_MS = 15_000
/** How many threads an account re-pick writes before the loop gets a turn. */
export const REFRESH_SLICE = 100
const PROVIDER_TICK_MS = 5_000

/** What `session.list` narrows by: archived or not, one project, Work's threads alone (`scope: 'work'`, the Work column's archived list). */
export type ListOptions = { archived?: boolean; projectId?: string; scope?: 'work' }

/** How long a thread's first message waits for Work's notice (a sign-in check reads kept state; 10 s at worst). */
const FIRST_NOTICE_MS = 3_000

export class SessionRegistry {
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
  markRead(items: readonly { sessionId: string; at?: number }[]): void {
    for (const { sessionId, at } of items) {
      const next = this.store.markSessionRead(sessionId, at)
      this.noteRead(next ?? this.row(sessionId))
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
  markUnread(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      this.readThrough.delete(id)
      const next = this.store.markSessionUnread(id)
      if (next) this.notifyMeta(next, 'read')
    }
  }

  private closed = false
  private handles = new Map<string, DriverHandle>()
  /** Approvals raised through requestApproval, per session: requestId →
   *  settle. Drivers with their own prompt loop (codex) keep theirs. */
  private pendingApprovals = new Map<string, Map<string, (allow: boolean, auto?: boolean) => void>>()
  /** The tool each of those approvals guards, by `<sessionId>\0<requestId>`: an add-on's card is allowed only by a person with admin (addons.ts mayAllow). */
  private pendingApprovalTools = new Map<string, string>()
  /** Those approvals Away denies rather than allows (ApprovalRequest.awayDenies), by the same key: the flip to away reads it (answerWaitingCards). */
  private pendingAwayDenies = new Set<string>()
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
  private readonly steers = new Map<string, Map<string, { state: SteerState; fallback: boolean; pointed?: number }>>()
  /** The shell and subagent calls open in each thread's turn, for a steer to move aside (steerMove.ts). */
  private readonly callsInFlight = new CallsInFlight()
  /** A steer sits unread behind a call still under the floor: the timer that moves the call when it gets there. */
  private readonly steerMoveTimers = new Map<string, NodeJS.Timeout>()
  /** Calls the harness is being asked to move right now, by call id: the answer every caller shares. */
  private readonly movingCalls = new Map<string, Promise<boolean>>()
  /** The steers each harness took: only its own unread ones move its calls, never those a harness before it left unread. */
  private readonly steersTaken = new WeakMap<DriverHandle, Set<string>>()
  /** A live steer's words and writer, by steer id, so a Stop that cancels it
   *  in the harness can send it again (stopSteer.ts); `seenAt` is the
   *  thread's output count when the model was shown it. Dropped once a turn
   *  that read it settles. */
  private readonly steerWords = new Map<string, { sessionId: string; text: string; by: UserTextBy; attachments?: Attachment[]; seenAt?: number }>()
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
  /** Threads whose turn is a /compact the queue released: nothing steers into it; it ends at the settle. */
  private readonly commandTurns = new Set<string>()
  /** When a person's Stop last reached the harness, and when that stopped turn settled (isStopEcho). */
  private readonly stopPressedAt = new Map<string, number>()
  private readonly stopSettledAt = new Map<string, number>()
  /** Masters the person stopped while they watched: idle for real (no slot) until the next turn starts. */
  private readonly stopWatching = new Set<string>()
  /** The user row (its seq) the first-output watchdog re-queued once; a second silence on it fails the turn. */
  private readonly silenced = new Map<string, number>()
  /** Threads whose next idle is an error: the message went unanswered twice. */
  private readonly silenceFailed = new Set<string>()
  /** The gateway's open requests per thread, id → when it went out (providerRequest). */
  private readonly providerOpen = new Map<string, Map<number, number>>()
  private providerTicker: NodeJS.Timeout | null = null
  /** The agent ids a live wait_for_agent of each thread covers, with how many waits name each (setAwaiting). */
  private readonly awaiting = new Map<string, Map<string, number>>()
  /** A tool call held before it runs, per thread and per hold (computer/schedule.ts: "Waiting for the Mac to be free";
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
  /** The task a harness started for a call, per thread: its id names the call's output file (DriverCtx.observeRun). */
  private readonly callTasks = new Map<string, Map<string, string>>()
  /** Where each thread's landing stands, as its line says it, and since when (mergeReview.ts; setLanding). */
  private readonly landings = new Map<string, { line: string; since: number }>()
  /** When each thread's wait on its agents began, kept across a wait_for_agent that timed out and was called again. */
  private readonly awaitSince = new Map<string, { since: number; endedAt: number | null }>()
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
  /** What each live harness was last told about away (awayPrompts.ts): its
   *  spawn's mechanics, a whisper, or a catch-up ahead of its next turn. A
   *  harness with no entry was told nothing, which reads as off. */
  private readonly awayToldAs = new Map<string, boolean>()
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
  /** Boot-resume threads past the cap, queued with their nudge (the restart's time) until a slot frees. */
  private readonly queuedResumes = new Map<string, number>()
  /** Queued threads whose start is in flight: Start now and the scheduler never start one twice. */
  private readonly startingQueued = new Set<string>()
  private queueListeners = new Set<QueueListener>()
  private draining = new Set<string>()
  /** Subagent settle reports awaiting a busy parent — delivered straight
   *  to the harness on idle, ahead of the user queue, never through it. */
  private pendingReports = new Map<string, AgentReport[]>()
  /** Reports taken off the list for a send still on its way to the harness (queued at the cap, booting): on disk until it lands. */
  private claimedReports = new Map<string, AgentReport[]>()
  /** Those of the claimed whose text sits in the thread's held notices (a message of the person's will carry them). */
  private noticeReports = new Map<string, AgentReport[]>()
  /** Completed-turn pass state: armed at turn-complete, fired at idle. */
  private passPending = new Map<string, TurnPass>()
  private passActive = new Set<string>()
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
  private phases = new Map<string, Extract<AgentEvent, { type: 'phase' }>>()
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
  /** Per-session derived folds (task tally, goal, trailing error) — the
   *  persisted session_folds rows, loaded once at construction and kept
   *  current by append(). list() reads these and never the event log. */
  private folds = new Map<string, FoldRow>()
  /** Sessions whose in-memory fold is ahead of its stored row: a streamed
   *  delta moves only the watermark, so the write waits for the next
   *  non-delta event or the timer instead of running once per token. */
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
  checkpoints: Pick<CheckpointTurns, 'ensure'> | null = null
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
  /** Lines from the app to the harness outside any user message, waiting
   *  for the next message when no turn was live to take them (whisper). */
  private notices = new Map<string, string[]>()
  /** Threads reminded to write notes in the current context window. */
  private notesReminded = new Set<string>()
  /** The running turn committed or merged / called update_notes. */
  private turnCommitted = new Set<string>()
  private turnNoted = new Set<string>()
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
    this.masterRules = new MasterRules({
      getSession: (id) => store.getSession(id),
      getSetting: (key) => store.getSetting(key),
      setSetting: (key, value) => store.setSetting(key, value),
      batchChildren: (masterId) => this.batchChildren(masterId),
      hasUserText: (id) => store.hasUserText(id),
      live: () =>
        [...this.handles.keys()].filter((id) => isWorking(store.getSession(id)?.status)),
      whisper: (id, text) => this.whisper(id, text),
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
      // Each change of the State line is kept as its own timed row: a thread's status history.
      const line = statusChange(previous, doc.text)
      const row = line !== null ? this.row(sessionId) : null
      // The summary he asked for (postSummary): its row carries what it stands for.
      const span = row && line && source === 'tool' ? this.summarySpans.get(sessionId) : undefined
      if (span) this.summarySpans.delete(sessionId)
      // A master's line from an edit no tool refused (his panel, the file) is held to the cap at a word.
      if (row && line !== null) this.append(sessionId, { type: 'status-update', line: row.isMaster ? fitLine(line, STATUS_MAX_CHARS) : line, ...(span ? { summary: span } : {}) })
      if (source !== 'tool') return
      if (row && line) this.masterPosted(row, line)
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
      onMeta: (l) => this.onMeta(l),
      onRemoved: (l) => this.onRemoved(l),
      liveIds: () => this.liveIds(),
      cap: () => this.admission?.cap() ?? Number.POSITIVE_INFINITY,
      reclaimIdle: (n) => this.reclaimIdle(n),
      memoryLow: () => this.admission?.memoryLow() ?? false,
      log: (line) => console.log(line)
    })
    this.scheduler.attach()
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
    return new Set<string>([...this.handles.keys(), ...this.starting.keys()])
  }

  /** How long a thread sits idle before its harness may give its slot to the queue. */
  reclaimGraceMs = RECLAIM_GRACE_MS

  /** Put down up to `n` idle harnesses, longest idle first, so queued
   *  threads get their slots (scheduler.ts); what the idle sweep does after
   *  ten minutes, sooner because someone waits. A thread with anything
   *  still coming at its idle (the turn pass, queued messages, reports, a
   *  drain) keeps its harness; one idle under the grace is counted in
   *  `nextAt`. */
  reclaimIdle(n: number, now = Date.now()): { freed: number; nextAt: number | null } {
    const ready: { id: string; last: number }[] = []
    let nextAt: number | null = null
    const index = this.indexOf()
    for (const id of this.handles.keys()) {
      if (index.byId.get(id)?.status !== 'idle') continue
      if (this.passActive.has(id) || this.passPending.has(id) || this.draining.has(id)) continue
      if ((this.queues.get(id)?.length ?? 0) > 0 || this.reportsDue(id)) continue
      const last = this.lastActivity.get(id) ?? 0
      if (now - last < this.reclaimGraceMs) {
        nextAt = Math.min(nextAt ?? Infinity, last + this.reclaimGraceMs)
        continue
      }
      ready.push({ id, last })
    }
    ready.sort((a, b) => a.last - b.last)
    const picked = ready.slice(0, n)
    for (const { id } of picked) {
      const handle = this.handles.get(id)
      this.handles.delete(id)
      void handle?.dispose().catch(() => {})
    }
    return { freed: picked.length, nextAt: picked.length < n ? nextAt : null }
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
  queueResume(sessionId: string, restartedAt: number): void {
    this.resumePending.delete(sessionId)
    const meta = this.store.getSession(sessionId)
    if (!meta || meta.archived || meta.status === 'paused') return
    this.queuedResumes.set(sessionId, restartedAt)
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
    if (this.startingQueued.has(sessionId)) return false
    this.assertNotMoving(sessionId)
    this.startingQueued.add(sessionId)
    try {
      const restartedAt = this.queuedResumes.get(sessionId)
      if (restartedAt !== undefined) {
        this.queuedResumes.delete(sessionId)
        return await this.resumeStopped(sessionId, { restartedAt })
      }
      const q = this.queues.get(sessionId) ?? []
      const held = q.shift()
      if (held) {
        this.queues.set(sessionId, q)
        this.notifyQueue(sessionId)
        await this.send(sessionId, held.text, held)
        return true
      }
      // Nothing held (the host restarted since): the last user row is the
      // message; its stamp is read back the way an echoed send does.
      const row = this.store.lastUserRow(sessionId)
      if (!row || row.event.type !== 'user-text') {
        this.append(sessionId, { type: 'status', status: 'idle' })
        return false
      }
      await this.send(sessionId, row.event.text, { attachments: row.event.attachments, ask: row.event.ask, echoed: { first: row.first }, ts: row.ts })
      return true
    } finally {
      this.startingQueued.delete(sessionId)
    }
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

  /** Write every deferred fold row now. */
  flushFolds(): void {
    if (this.foldTimer) clearTimeout(this.foldTimer)
    this.foldTimer = null
    for (const id of this.foldDirty) {
      const fold = this.folds.get(id)
      if (fold) this.store.putFold(fold)
    }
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
      for (const l of this.metaListeners) l(decorated, 'folds')
    }
  }

  /**
   * The in-memory task fold, or null while it is being read. A session first
   * appended to in this process starts from its stored fold row: when the row
   * and its task snapshot stand at the log's last row (the usual case: every
   * non-delta append writes them) the fold is warm at once, with no read. A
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
    if (this.closed) return Promise.resolve()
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
   * A 'watching' session is never swept, with no cap: its background
   * tasks and crons live in the harness process and resume cannot bring
   * them back. It settles idle on its own when the work lands.
   */
  startIdleSweep(idleMs = IDLE_DISPOSE_MS): void {
    this.sweepTimer = setInterval(() => {
      const now = Date.now()
      for (const [id, handle] of this.handles) {
        const meta = this.store.getSession(id)
        const last = this.lastActivity.get(id) ?? 0
        if (meta?.status === 'idle' && now - last > idleMs) {
          this.handles.delete(id)
          void handle.dispose().catch(() => {})
          // A slot freed: the queue moves.
          this.scheduler.schedule()
        }
      }
    }, 60_000)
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
  async resumeStopped(sessionId: string, opts: { restartedAt?: number } = {}): Promise<boolean> {
    if (this.closed) return false
    this.resumePending.delete(sessionId)
    const meta = this.store.getSession(sessionId)
    if (!meta || meta.archived || meta.status === 'paused') return false
    // The boot brings back turns a restart cut. One that had already failed on a limit or a cut turn (a watching
    // master among them) is the limit resumer's: its cap and its clock decide, and it gets one nudge, not two.
    if (opts.restartedAt !== undefined && this.resumer.rowOf(sessionId) && this.storedContinuableError(sessionId)) return false
    this.assertNotMoving(sessionId)
    await this.dropHandle(sessionId)
    this.harnessGoneSince.delete(sessionId)
    if (this.closed) return false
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
    // A cut turn goes on as the turn it was; a watching thread's nudge is the app's.
    this.nextTurnBy.set(sessionId, meta.status === 'watching' || lost ? 'app' : this.turnStartedBy(sessionId))
    this.append(sessionId, { type: 'status', status: 'starting' })
    const anchored = this.store.updateSession(sessionId, { busySince: anchor, pausedAt: null, frozenActiveElapsed: null })
    if (anchored) this.notifyMeta(anchored)
    try {
      void this.armBaseline(sessionId)
      const handle = await this.handleFor(sessionId)
      this.lastActivity.set(sessionId, Date.now())
      const cause = when
        ? `The host restarted during your turn at ${when}; continue where you left off.`
        : 'The harness behind your turn was gone and has been started again; continue where you left off.'
      await handle.send(
        lost
          ? lostWatchNudge(lost, when)
          : `<host-restarted>\n${cause} Check your task list and your last few actions, finish anything half-done, and keep going. A command that was running, in the foreground or the background, died with the harness: start it again if it is still needed. Do not restart completed work. If the work was already complete, say so in one short line.\n</host-restarted>`
      )
    } catch (error) {
      if (this.closed) return false
      if (error instanceof BootStopped) return false
      const current = this.store.getSession(sessionId)
      if (current && current.status !== 'paused') {
        this.append(sessionId, { type: 'status', status: 'error' })
      }
      throw error
    }
    this.append(sessionId, {
      type: 'status',
      status: 'running',
      detail: when ? `Resumed after the host restarted at ${when}` : 'Resumed on a fresh harness'
    })
    this.lastActivity.set(sessionId, Date.now())
    return true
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
    const handle = this.handles.get(sessionId)
    if (handle && handle.alive?.() !== false) return false
    this.harnessGoneSince.delete(sessionId)
    const status = this.store.getSession(sessionId)?.status
    if (status === 'running' || status === 'starting') this.markStopped(sessionId, now)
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
    for (const s of this.store.listSessions()) {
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
    for (const s of index.byId.values()) {
      if ((opts.archived === undefined || s.archived === opts.archived) && (opts.projectId === undefined || s.projectId === opts.projectId) && (opts.scope === undefined || s.scope === opts.scope)) rows.push(s)
    }
    return rows.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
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

  /** Whether this host shows the id: a row of the index, so not a move's
   *  tombstone or a landing still hidden (what `session.list` lists). */
  knows(sessionId: string): boolean {
    return this.indexOf().byId.has(sessionId)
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

  /** The unarchived root threads of a master, decorated, oldest first
   *  (batch.ts batchChildren): read off the index's byMaster, never the table. */
  batchChildren(masterId: string): SessionMeta[] {
    const index = this.indexOf()
    return (index.byMaster.get(masterId) ?? [])
      .filter((s) => !s.archived)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((s) => this.decorate(s, index))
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
   *  workspace's path, else its cwd. */
  reportsRootFor(meta: Pick<SessionMeta, 'projectId' | 'workspaceId' | 'cwd'>): string {
    const project = meta.projectId ? this.store.getProject(meta.projectId) : null
    const workspaceId = project?.workspaceId ?? meta.workspaceId
    const ws = workspaceId ? this.store.listWorkspaces().find((w) => w.id === workspaceId) : null
    return ws?.path ?? meta.cwd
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
      // The gateway classified the 429 it saw: its window stands where the harness's words name none, or only "rate limit".
      limit: event.limit && event.limit.window !== 'transient' ? event.limit : (gateway?.limit ?? event.limit ?? null),
      // A row the catalog lists but hides here (minCodexVersion) is unavailable; a model it never listed is not ours to judge.
      modelVisible: !listed || visibleModels(provider).some((m) => m.id === model),
      gateway,
      // Asked of the account the provider refused, when the gateway saw it.
      roomElsewhere: () => (picked ? (this.limits?.roomElsewhere?.(picked, model, gateway?.account ?? account) ?? null) : null),
      opensAt: () => (picked ? (this.limits?.opensAt?.(picked, model) ?? null) : null)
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
    } else this.expectAccount(sessionId, { fresh: true })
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
   * room (under the cap, nothing queued, memory clear). Answers whether it
   * booted.
   */
  focusBoot(meta: SessionMeta): boolean {
    const id = meta.id
    if (meta.archived || (meta.status !== 'idle' && meta.status !== 'done')) return false
    if (this.handles.has(id) || this.starting.has(id) || this.store.movingTo(id)) return false
    const now = Date.now()
    const last = this.focusBoots.get(id)
    if (last !== undefined && now - last < FOCUS_BOOT_EVERY_MS) return false
    if (!this.scheduler.hasRoom()) return false
    this.focusBoots.set(id, now)
    this.focusBooted.add(id)
    void this.handleFor(id).catch(() => this.focusBooted.delete(id))
    return true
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
  setAccount(sessionId: string, account: string | null): void {
    // Landing elsewhere lifts the sign-in row's filter; coming back to the
    // same dead account (nothing else had room) does not.
    if (this.signIns.get(sessionId) !== account) this.signIns.delete(sessionId)
    const meta = this.store.getSession(sessionId)
    if (!meta || (meta.account ?? null) === account) return
    const next = this.store.setSessionAccount(sessionId, account)
    if (next) this.notifyMeta(next)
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
      await this.dropHandle(id, { orphan: true })
      ended++
    }
    return ended
  }

  /** Keep a thread's shown account the one its next send will use. With
   *  no live process nothing is warm on its account, so it re-picks fresh:
   *  the best account for its model now. With a process the sticky pick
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
  private onLimitError(sessionId: string, window: LimitWindow): void {
    if (window === 'transient' || !this.limits || this.limited.has(sessionId)) return
    const meta = this.store.getSession(sessionId)
    const routed = meta ? pickedProviderOf(meta.provider, meta.model) : null
    if (!meta || !routed) return
    // The stop this switch is for: a Stop, a pause or a continue takes it off the books, a newer failure replaces it,
    // and his own message clears the failure it was made by.
    const stop = this.resumer.rowOf(sessionId)
    const next =
      routed === 'antigravity'
        ? Promise.resolve(this.agySwitchFor(meta))
        : this.limits.failover(sessionId, { provider: routed, model: meta.model ?? null, window, account: meta.account ?? null })
    const switching = next
      .then((switched) => {
        if (this.closed || !switched || !stop || this.resumer.rowOf(sessionId) !== stop || !this.storedContinuableError(sessionId)) return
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
   *  stop waits there for room, or for Opus 5.5 where a Fable thread may fall back. */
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

  /** The computer's switches: the first two on until he turns one off, the Google one off until he turns it on. */
  limitSettings(): Required<LimitSettings> {
    const on = (key: string, fallback: boolean): boolean => {
      const raw = this.store.getSetting(key)
      return raw === null ? fallback : raw === '1'
    }
    return {
      resume: on(LIMIT_RESUME_SETTING, DEFAULT_LIMIT_SETTINGS.resume),
      fableFallback: on(FABLE_FALLBACK_SETTING, DEFAULT_LIMIT_SETTINGS.fableFallback),
      agySwitch: on(AGY_SWITCH_SETTING, DEFAULT_LIMIT_SETTINGS.agySwitch)
    }
  }

  setLimitSettings(patch: Partial<LimitSettings>): LimitSettings {
    const before = this.limitSettings()
    if (patch.resume !== undefined) this.store.setSetting(LIMIT_RESUME_SETTING, patch.resume ? '1' : '0')
    if (patch.fableFallback !== undefined) this.store.setSetting(FABLE_FALLBACK_SETTING, patch.fableFallback ? '1' : '0')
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

  /** A thread the host had been going to resume, and now will not: whoever held its settle back reports it (a far owner). */
  onResumeEnded(listener: (sessionId: string) => void): () => void {
    this.resumeEnded.add(listener)
    return () => this.resumeEnded.delete(listener)
  }

  /** He pressed Continue on the thread: the night's count starts over for its tree, and the stops his Continue
   *  covers (the thread and what it started) are his now, off the host's books, so a host resume in flight sends
   *  nothing after his. A failed sibling keeps its own. */
  tookOver(sessionId: string, by: { owner: boolean } = { owner: true }): void {
    // Only his own press starts the count over; any Continue takes the stops it covers off the host's books.
    if (by.owner) this.resumer.heard(this.rootSessionOf(sessionId))
    this.resumer.halted(this.sessionTree(sessionId).map((session) => session.id))
  }

  /** Whether the thread is the limit resumer's to bring back: a stop on the books with its failure still showing.
   *  The boot resumer passes such a thread over. */
  limitOwned(sessionId: string): boolean {
    return !!this.resumer.rowOf(sessionId) && this.storedContinuableError(sessionId)
  }

  /** Start the resumer's clock (the server, once the accounts are known). Reports a restart carried over go in now
   *  for a thread at rest that nothing holds: never one whose last turn failed or was stopped, which waits as it did. */
  startLimitResumer(everyMs?: number): void {
    this.resumer.start(everyMs)
    this.resumer.kick(0)
    this.limitStamps ??= setInterval(() => this.restampLimits(), everyMs ?? RESUME_TICK_MS)
    this.limitStamps.unref?.()
    // A thread the boot resumer is about to bring back is its to wake: the reports go in when that turn settles.
    const booting = new Set(this.store.listResumeAfterBoot().map((row) => row.sessionId))
    for (const id of [...this.pendingReports.keys()]) {
      if (booting.has(id) || this.storedContinuableError(id) || this.store.lastTurnStopped(id)) continue
      this.resumerHost().released(id)
    }
  }

  /** Whether the thread's model has room now, on its own account or another; null when the host cannot say. */
  private roomNow(meta: SessionMeta): boolean | null {
    const routed = limitProviderOf(meta)
    if (!routed) return null
    const model = meta.model ?? null
    const account = routed === 'antigravity' ? agyRowOf(meta.account) : (meta.account ?? null)
    if (this.limits?.hasRoom?.(routed, model, account) === true) return true
    // Muse has no gateway to move a thread's request: its own account's room is the whole answer. So has a Google
    // account, unless his switch lets an unpinned thread move to another (docs/agents/antigravity.md "Holding and switching").
    if (routed === 'antigravity') return this.limitSettings().agySwitch && !this.pinOf(meta) && this.limits?.roomElsewhere?.(routed, model, account) === true
    return routed === 'muse' ? false : (this.limits?.roomElsewhere?.(routed, model, account) ?? null)
  }

  /** A Fable thread while Opus 5.5 has room: it could go on as Opus now. */
  private canFallBack(meta: SessionMeta): boolean {
    return isFableModel(meta.provider, meta.model) && this.limits?.roomElsewhere?.('claude', FABLE_FALLBACK_MODEL, null) === true
  }

  /** A stop's limit as the limits strip reads it (src/shared/limitStrip.ts), by the host's picture now: when the
   *  model is back and how old that read is, whether it has room, and whether the thread could go on as Opus 5.5.
   *  The last known time stays once room is back; while the model is still out and the picture names no time, none is kept. */
  private limitNow(meta: SessionMeta, limit: NonNullable<Failure['limit']>): NonNullable<Failure['limit']> {
    const routed = limitProviderOf(meta)
    const model = meta.model ?? null
    const at = routed && !this.limits?.opensRead ? (this.limits?.opensAt?.(routed, model) ?? null) : null
    const opens = routed ? (this.limits?.opensRead?.(routed, model) ?? (at === null ? null : { at, asOf: null })) : null
    const room = this.roomNow(meta)
    // A provider whose accounts are not on the host's books keeps the time its own harness named.
    const kept = room === true || !routed ? { resetsAt: limit.resetsAt, asOf: limit.asOf ?? null } : { resetsAt: null, asOf: null }
    return {
      ...(limit.window !== undefined ? { window: limit.window } : {}),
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
      // "Owed" is the resumer's word of now: a stop it no longer owes (its switch is off and Fable has room again, so
      // the fallback that owed it is moot) must not read as on its way, which would hide the strip's press.
      if (stale.failure.resume?.state === 'owed' && !this.resumer.owes(id)) this.markResume(id, null)
      const fold = this.folds.get(id) ?? stale
      const failure = fold.failure
      if (!failure?.limit) continue
      const limit = this.limitNow(meta, failure.limit)
      if (sameLimit(limit, failure.limit)) continue
      this.putFold({ ...fold, failure: { ...failure, limit } })
      this.notifyMeta(this.store.getSession(id) ?? meta, 'accounts')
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
          atRest:
            (meta.status === 'idle' || meta.status === 'error' || meta.status === 'watching') &&
            this.canContinueError(meta) &&
            !this.starting.has(id) &&
            !this.limited.has(id) &&
            // The boot resumer has not passed it over yet.
            !this.resumePending.has(id) &&
            !(this.queues.get(id)?.length ?? 0),
          archived: meta.archived === true,
          paused: this.isTreePaused(id),
          // Where the picture cannot say, a switch of account that landed for this stop is room, by the forced poll that made it.
          room: this.roomNow(meta) ?? (this.limitReasons.has(id) ? true : null),
          fallback: this.limitSettings().fableFallback && this.canFallBack(meta),
          liftsAt: routed ? (this.limits?.capLiftsAt?.(routed, model, this.folds.get(id)?.failure?.account ?? account) ?? null) : null
        }
      },
      mark: (id, resume) => this.markResume(id, resume),
      resume: async (rootId, ids, reason, made, fallback, claimed) => {
        // The stop this resume was claimed for, its failure still showing: a Stop, a pause, an archive, his own message
        // or Continue, or a newer failure while this runs, and that thread gets nothing more from it.
        // The computer's switch for this kind of resume must still be on, too.
        const allowed = (id: string): boolean => (fallback.includes(id) ? this.limitSettings().fableFallback : this.limitSettings().resume)
        const still = (id: string): boolean => !this.closed && claimed(id) && this.storedContinuableError(id) && allowed(id)
        for (const id of ids) {
          if (!still(id)) continue
          const why = stopWhyOf(this.folds.get(id)?.failure) ?? 'limit'
          const moved = fallback.includes(id)
          if (moved) {
            // Fable is out everywhere: the thread goes on as Opus 5.5 at the effort and context it had, and stays there.
            await this.tune(id, { model: FABLE_FALLBACK_MODEL }, { hold: true, still: () => still(id) })
            if (!still(id)) continue
          } else if (!this.handles.has(id)) this.expectAccount(id, { fresh: true })
          // Each stopped thread took the best account for its model, as Route automatically does. One row says what happened.
          this.append(id, { type: 'notice', kind: 'limit', message: resumedWords(moved ? 'fallback' : why, made) })
          this.limitReasons.delete(id)
        }
        return this.continueRun(rootId, reason, undefined, { only: new Set(ids), still })
      },
      gaveUp: (id, why, made) => {
        if (this.closed) return
        this.append(id, { type: 'notice', kind: 'limit', message: gaveUpWords(why, made) })
      },
      report: (id) => {
        const meta = this.row(id)
        if (this.closed || !meta) return
        notifyParentOfSettle(this, meta)
        for (const listener of this.resumeEnded) listener(id)
      },
      released: (id) => {
        const meta = this.store.getSession(id)
        if (!meta || meta.archived || this.capHolds.has(id)) return
        if ((meta.status === 'idle' || meta.status === 'watching') && !this.isTreePaused(id)) this.drainSettled(id)
      }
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
  createWorkspace(path: string, name?: string, opts: { linkId?: string; kind?: 'work'; sector?: string | null } = {}): Promise<WorkspaceMeta> {
    const key = workspacePathKey(path)
    const inFlight = this.creatingWorkspaces.get(key)
    if (inFlight) return inFlight
    const run = this.createWorkspaceNow(path, key, name, opts).finally(() => this.creatingWorkspaces.delete(key))
    this.creatingWorkspaces.set(key, run)
    return run
  }

  private async createWorkspaceNow(path: string, key: string, name: string | undefined, opts: { linkId?: string; kind?: 'work'; sector?: string | null }): Promise<WorkspaceMeta> {
    const existing = this.store.listWorkspaces().find((w) => workspacePathKey(w.path) === key)
    // A folder is one workspace: a Work create never turns a code workspace's folder into a job.
    if (existing && opts.kind === 'work' && workspaceKindOf(existing) !== 'work') throw new Error(`${existing.name} is a code workspace at that folder`)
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
      ...(opts.kind === 'work' ? { kind: 'work' as const, ...(opts.sector ? { sector: opts.sector } : {}) } : {}),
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

  /** Re-reads the GitHub repo of every git workspace whose git config changed
   *  since it was last read (or was never read). Reads files only, never
   *  spawns, and pushes the catalog only when a slug changed. The inbox
   *  refresh calls this; nothing runs it at boot. */
  async refreshWorkspaceRepos(): Promise<WorkspaceMeta[]> {
    let changed = false
    for (const ws of this.store.listWorkspaces()) {
      if (!ws.git) continue
      const checkedAt = ws.githubRepoCheckedAt ?? null
      if (checkedAt !== null) {
        const mtime = await gitConfigMtime(ws.path)
        if (mtime !== null && mtime <= checkedAt) continue
      }
      const repo = await githubRepoOf(ws.path)
      this.store.setWorkspaceGithubRepo(ws.id, repo, Date.now())
      if (repo !== (ws.githubRepo ?? null)) changed = true
    }
    if (changed) this.notifyCatalog('workspaces')
    return this.store.listWorkspaces()
  }

  /** Removes the workspace, its projects, and their threads (worktrees stay on disk). */
  async deleteWorkspace(workspaceId: string): Promise<void> {
    for (const s of this.store.sessionsOfWorkspace(workspaceId)) {
      if (!s.parentId) await this.delete(s.id) // one-off chats; roots cascade
    }
    const projectIds = this.store.deleteWorkspace(workspaceId)
    for (const pid of projectIds) await this.deleteProjectSessions(pid)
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
    return {
      linkId,
      workspaceLinkId,
      name: p.name,
      branch: p.branch,
      mode: p.mode,
      workspacePath: ws.path,
      cwd: p.cwd,
      ...(ws.githubRepo ? { workspaceGithubRepo: ws.githubRepo } : {})
    }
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
    if (thread.parentId) throw new Error(`session ${sessionId} is a subagent; only a root thread can be a master`)
    if (!!thread.isMaster === master) return
    const next = this.store.updateSession(sessionId, { isMaster: master })
    this.store.setSetting(masterDeclinedKey(sessionId), master ? null : '1')
    if (next) this.notifyMeta(next)
    this.heardPin(thread, master)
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
  private heardPin(thread: SessionMeta, master: boolean, opts: { self?: boolean } = {}): void {
    const sessionId = thread.id
    const booted = this.handles.has(sessionId)
    const up = booted || this.starting.has(sessionId)
    this.dropNotices(sessionId, master ? (t) => t.startsWith('<master-unpinned>') : (t) => t.startsWith('<master-pinned>'))
    // Unpinned, a master watching its batch has nothing to watch: idle.
    const unwatched = !master && thread.status === 'watching'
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
        // The batch tools are behind tool search only on a harness that listed them deferred: a chat that could pin itself (apptools.ts batchToolsFor).
        masterPinNotice(master, { self: opts.self, deferred: thread.provider === 'claude' && chatPinsItself(thread), mechanics: masterMechanicsFor(thread) })
      )
  }

  /** A code chat that starts a thread is a master from that start
   *  (docs/master-threads.md "A chat pins itself"): since November every
   *  chat that started a thread was one, pinned by hand. Called by
   *  app_start_thread before the create, so the new thread carries the
   *  chat's id; the pin is on the row at once, told to the thread only
   *  once the start went through (`started`), and taken back when it did not
   *  (`refused`), so a refused start leaves a chat a chat. Null when the
   *  rule does not hold: a Work chat or a marked one, a chat that is itself
   *  in a batch (its starts follow that batch), one with no project (a
   *  batch runs its steps on a project), and one he unpinned. */
  selfPin(sessionId: string): { started(): void; refused(): void } | null {
    let pending = this.selfPins.get(sessionId)
    const thread = pending?.thread ?? this.store.getSession(sessionId)
    if (!thread) return null
    if (!pending) {
      if (!chatPinsItself(thread) || this.store.getSetting(masterDeclinedKey(sessionId))) return null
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
      this.heardPin(thread, true, { self: true })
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
  /** A chat's pin while the starts that set it are still out (selfPin): the row before the pin, how many starts are out, whether the thread was told. */
  private selfPins = new Map<string, { thread: SessionMeta; out: number; told: boolean }>()

  /** An existing root thread joins a master's batch (batch.ts adopt): its
   *  masterId, and its startedBy when it had none. */
  setBatchMembership(sessionId: string, masterId: string): void {
    const thread = this.store.getSession(sessionId)
    if (!thread) throw new Error(`unknown session: ${sessionId}`)
    this.assertBatchScope(thread, masterId)
    const next = this.store.updateSession(sessionId, { masterId, ...(thread.startedBy ? {} : { startedBy: masterId }) })
    if (next) this.notifyMeta(next)
    // It ran before it joined: at its next turn it hears the master's standing rules whole (masterRules.ts).
    this.masterRules.adopted(sessionId)
  }

  /**
   * A batch holds threads of one scope (work/scope.ts): a master steers its
   * batch threads, so a Work master with a code thread in its batch would
   * reach the person's own MCP servers through it, and a code master would
   * be instructing a Work thread. A master this host does not hold (another
   * host's) takes no Work thread, and of marked code threads only one that
   * came across a link from another host: its starter's host, which holds
   * the master, put it in that batch by its own rule (`batchMembershipOf`).
   */
  private assertBatchScope(thread: SessionMeta, masterId: string, cameAcross = false): void {
    const master = this.store.getSession(masterId)
    const facts = this.scopeFacts()
    // `cameAcross`: the create was another host's start across a link (crossHostThreads.ts startLinkedCode), which stamped the mark itself.
    const farMarked = marked(thread) && (cameAcross || thread.linkFrom!.host !== hostOf(facts))
    if (!master ? sessionScopeOf(thread) !== 'work' && (!marked(thread) || farMarked) : batchMayHold(facts, master, thread)) return
    throw new WorkRefused('refused: a batch holds threads of one scope: a Work master takes only the Work threads of its own workspace and the code threads it started across a link, and a Work thread joins no batch but its own job\'s or a linked code workspace\'s.')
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
    // whole once (`explicitModels`); from then on a missing model is off.
    if (!rules || this.store.getSetting(`${key}:explicit`)) return rules
    const upgraded = explicitModels(rules)
    this.store.setSetting(key, JSON.stringify(upgraded))
    this.store.setSetting(`${key}:explicit`, '1')
    return upgraded
  }

  /** null clears: global reverts to defaults, an override goes away.
   *  Applies to orchestrators started after the change (resume keeps
   *  running ones on the old prompt until they idle out). */
  setOrchestrationRules(workspaceId: string | null, rules: OrchestrationRules | null): void {
    const key = workspaceId ? `orchestration-rules:${workspaceId}` : 'orchestration-rules'
    this.store.setSetting(`${key}:explicit`, rules ? '1' : null)
    this.setSyncedSetting(key, rules ? JSON.stringify(rules) : null)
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
  completePlan(sessionId: string, args: { summary?: string } = {}): Promise<CompleteResult> {
    return completePlan(this.planFlow(), sessionId, args)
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
      listSessions: () => this.closed ? [] : this.store.listSessions(),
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
      buildRow: (masterId) => this.masterRules.pickFor(masterId, 'implementer'),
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

  /** The rows Work's scope rule reads (work/scope.ts). */
  private scopeFacts(): ScopeFacts {
    return {
      workspaces: () => this.store.listWorkspaces(),
      project: (id) => this.store.getProject(id),
      session: (id) => this.store.getSession(id)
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
    const { routineRunId, farWork, ceiling, before, linkFrom, ...sendOpts } = opts
    const created = await this.create(raw, { handoff: false, routineRunId, farWork, ceiling, eager: !before, ...(linkFrom ? { linkFrom } : {}) })
    if (this.closed) throw new BootStopped()
    if (before) await before(created)
    if (this.closed) throw new BootStopped()
    let stored = false
    try {
      await this.send(created.id, text, {
        ...sendOpts,
        onStored: () => {
          if (this.closed) return
          stored = true
          linkPlanHandoff(this.planFlow(), this.store.getSession(created.id) ?? created)
        }
      })
    } catch (err) {
      if (!this.closed && !stored && this.store.getSession(created.id)) await this.delete(created.id).catch(() => {})
      throw err
    }
    if (this.closed) throw new BootStopped()
    return this.get(created.id) ?? created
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
    const created = await this.create(spec, { ceiling, eager: !before })
    if (!before) return created
    await before(created)
    const after = this.get(created.id) ?? created
    // A folded `send` that stored its row owns the boot (admitted or queued as any send); else the create's own eager boot, after the steps.
    if (!this.store.hasUserText(created.id) && this.scheduler.admit(after, { first: true, optIn: this.wantsQueue(after) }) === 'start') void this.handleFor(after.id).catch(() => {})
    return after
  }

  async create(raw: CreateSessionInput, internal: { handoff?: boolean; routineRunId?: string; farWork?: boolean; ceiling?: SessionMeta['permission']; eager?: boolean; linkFrom?: LinkFrom; cwd?: string } = {}): Promise<SessionMeta> {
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
    const stamped = stampScope(this.scopeFacts(), {
      asked: { scope: params.scope, parentId: params.parentId, startedBy: params.startedBy, threadType: params.threadType, workspaceId: params.workspaceId, fromJob: params.fromJob ?? null },
      project: project ?? null,
      workspace: workspace ?? null,
      enabled: workEnabled(this.store)
    })
    const stamp = stamped?.scope === 'work' ? stamped : null
    // A marked thread's own start in a code workspace, for a job of another host: this host's rows are a copy that can
    // lag his unlink, so the link is confirmed with the job's host first, and refused when it cannot be (Sol R3-S2).
    if (stamped?.scope === 'code' && stamped.linkFrom?.by === 'thread' && !params.parentId && stamped.linkFrom.host !== hostOf(this.scopeFacts())) {
      const named = project ? this.store.listWorkspaces().find((w) => w.id === project.workspaceId) : workspace
      if (named) {
        const facts = this.scopeFacts()
        const from = stamped.linkFrom
        // Named before the pull, which may take this host's copy of the row away.
        const job = linkedWorkspaceName(facts, from, 'work')
        const found = await checkLinked(facts, { host: from.host, workspaceId: from.workspaceId }, sideOf(facts, named), from.host, this.linkPull, {}, { confirm: true })
        if (found === 'unasked') throw new WorkRefused(unaskedWords(named.name, job, this.linkHostName(from.host)))
        if (found === 'not-linked') throw new WorkRefused(notLinkedWords(named.name, job))
      }
    }
    // A Work build's plan is one its own Work home wrote, or it has none (work/scope.ts `workPlanRefusal`).
    if (stamp && params.planPath && !params.parentId && !['planning', 'project-plan', 'research'].includes(params.threadType ?? '')) {
      const refused = workPlanRefusal(this.scopeFacts(), this.store.listSessions(), stamp.workspace, params.planPath)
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
    // A marked root thread in a project runs in its own git worktree, never the shared checkout: a CLAUDE.md, .mcp.json
    // or .claude/settings it writes reaches no thread of his: its own merge_branch lands none of them (links/rule.ts
    // harnessConfigFiles), so those wait for him (docs/agents/workspace-links.md).
    if (!stamp && linkFrom?.by === 'thread' && project && !params.parentId) {
      // The branch it lands is this one alone (work/links/rule.ts `linkBranch`: `tc/link-<id>`).
      const own = await linkWorktreeFor(project.cwd, project.branch, `link-${id}`)
      if (!own) throw new WorkRefused(`refused: a thread a job's thread starts runs in its own git worktree cut from the project branch, and ${project.name} is not a git checkout with one; nothing was started.`)
      cwd = own
    }
    // A code thread the host itself runs in a checkout of its own, whatever its project's folder: a merge's reviewer
    // reads the commit under review there (mergeReview.ts), never the project's shared checkout. The host's word
    // alone: a create from a client or a tool names no folder for a project's thread (`params.cwd`, above).
    if (!stamp && internal.cwd) cwd = internal.cwd
    const reportsRoot = this.reportsRootFor({
      projectId: params.projectId,
      workspaceId: workspace?.id ?? null,
      cwd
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
            ? projectPlanPathFor(cwd)
            : params.threadType === 'research'
              ? reportPathFor(reportsRoot, id)
              : (params.planPath ?? null),
      provider,
      model,
      // An effort the model it resolved to serves (another provider's model may not take his default's).
      reasoning: clampReasoning(provider, model, params.reasoning ?? d.reasoning),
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
      context1m: !!params.context1m && (!modelInfo(provider, model) || supportsContext1m(provider, model)),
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
      createdAt: now,
      updatedAt: now
    }
    if (meta.masterId && !meta.parentId && !(internal.farWork && stamp)) this.assertBatchScope(meta, meta.masterId, !!internal.linkFrom && !stamped?.linkFrom)
    if (internal.farWork && stamp) this.farWorkStarted.add(id)
    this.store.insertSession(meta)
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
        plannerOf(this.store.listSessions(), created, (x) => this.workspaceIdOf(x))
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
    if (internal.eager !== false && this.scheduler.admit(created, { first: true, optIn: this.wantsQueue(created) }) === 'start') {
      void this.handleFor(created.id).catch(() => {})
    }
    return created
  }

  /** Point a thread at the run settings a send or a continue asks for.
   *  A model id names its harness (resolveModel): asking this thread for
   *  another provider's model switches the thread to that provider rather
   *  than handing the harness a model it will reject. Returns the updated
   *  row and, on a provider switch, the transcript handoff the first
   *  message to the new harness must carry. */
  private async applyRunSettings(
    sessionId: string,
    meta: SessionMeta,
    opts?: RunSettings
  ): Promise<{ meta: SessionMeta; handoff: string }> {
    const routed = opts?.model
      ? resolveModel(opts?.provider ?? meta.provider, opts.model)
      : { provider: opts?.provider ?? meta.provider, model: undefined }
    // A Work thread never switches to a harness with no fence.
    // Nor does a marked code thread (fencedSession, docs/agents/workspace-links.md).
    const unfenced = fencedSession(meta) ? workProviderRefusal(routed.provider) : null
    if (unfenced) throw new WorkRefused(unfenced)
    const provider = routed.provider
    const reasoning = opts?.reasoning ?? meta.reasoning
    let handoff = ''
    if (provider !== meta.provider) {
      // Cross-harness switch: native resume can't follow, so the next
      // harness starts a fresh native session seeded with the transcript.
      handoff = transcriptHandoff(this.store.eventsAfter(sessionId, 0))
      await this.dropHandle(sessionId)
      if (this.closed) return { meta, handoff }
      // The old engine's accounting means nothing to the new one.
      this.liveContexts.delete(sessionId)
      this.store.setSessionContext(sessionId, null)
      const next = this.store.updateSession(sessionId, {
        provider,
        model: routed.model ?? CATALOG[provider].defaultModel,
        reasoning,
        nativeId: null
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
        await this.dropHandle(sessionId)
        if (this.closed) return { meta, handoff }
        const next = this.store.updateSession(sessionId, { model, reasoning })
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

  async send(
    sessionId: string,
    text: string,
    opts?: RunSettings & {
      attachments?: Attachment[]
      newPass?: boolean
      echoed?: QueuedSendOpts['echoed']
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
      /** startWith's hook: the first message's user row is on disk */
      onStored?: () => void
      /** Queue item's existing insertion time. */
      ts?: number
      /** Who wrote the message; the user row carries it. Absent: the app. */
      by?: UserTextBy
    }
  ): Promise<void> {
    // The hook is startWith's alone: never on a queued item or a retry.
    if (this.closed) return
    const { onStored, ts: queuedAt, ask: marked, ...rest } = opts ?? {}
    // A question starts nothing: it opens no pass, whatever button sent it.
    opts = asksQuestion(text, marked) ? { ...rest, ask: true, newPass: false } : rest
    let meta = this.store.getSession(sessionId)
    if (!meta) throw new Error(`unknown session: ${sessionId}`)
    this.assertNotMoving(sessionId)
    // Someone wrote to it: its next settle is theirs to hear, watching or not (quietWatchSettle).
    if (turnByOf(opts.by) !== 'app') this.writtenSince.set(sessionId, true)
    // He is here: the night's count of host resumes starts over for this tree.
    if (opts.by && writtenByOwner(opts.by)) this.resumer.heard(this.rootSessionOf(sessionId))
    // A thread that may not run at all (a mail chat whose Mail did not load) refuses the message, nothing stored.
    const refused = this.turnRefusalOf?.(sessionId)
    if (refused) throw new Error(refused)
    // His message into a thread that waits on a question answers the card (answerByMessage). With files it goes
    // into the turn as a steer, and the card is answered with a pointer once the harness has it.
    // The turn this message is sent into, read before anything is awaited: a steer that lands in a later one is that turn's own.
    const enteredTurn = this.steerEra.get(sessionId)
    // And the harness that turn runs on: a message a replacement takes is its own opening one.
    const heldAtEntry = this.handles.get(sessionId)
    if (!opts.echoed) {
      const card = this.answerByMessage(sessionId, text, { by: opts.by, steerId: opts.steerId, files: !!opts.attachments?.length, ask: opts.ask, provider: opts.provider, model: opts.model })
      if (card === 'answered') return
      if (card === 'steer') opts = { ...opts, steer: true, steerId: opts.steerId ?? randomUUID() }
    }
    // The queue item's insertion time follows the send when the scheduler releases it.
    this.spans.begin(sessionId, queuedAt)
    // A turn starts: a master the person stopped watching may watch again after it.
    this.stopWatching.delete(sessionId)
    // A new turn is never the old stop.
    this.stopping.delete(sessionId)
    this.stopAnswered.delete(sessionId)
    this.letAnswer.delete(sessionId)
    this.compactionFailed.delete(sessionId)
    this.stopBooting.delete(sessionId)
    this.quietSettles.delete(sessionId)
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
        this.storeUserRow(sessionId, meta, text, this.firstStamp(meta, text, { ...held, ...(successor ? { successor: successor.block } : {}) }), held, onStored)
        this.archiveFollowed(successor)
        this.queueAdd(sessionId, text, { ...held, echoed: { first: true } })
      } else this.queueAdd(sessionId, text, opts)
      return
    }
    // A real message starts a fresh turn — the error taint belongs to the
    // one that died. (The pass's own handle.send bypasses this method.)
    this.erroredTurns.delete(sessionId)
    // A message moves a held thread on (a cap hold, a stop the host held reports for): the reports parked meanwhile ride ahead of it.
    const held = this.resumer.holds(sessionId)
    // So do reports parked without a wake (a quiet watch settle): this message is the wake they ride.
    if (this.releaseCapHold(sessionId) || held || this.pendingReports.get(sessionId)?.some((r) => r.held)) this.carryReports(sessionId)
    // A completed plan that takes input again is open until plan_complete
    // is called anew (one whose build started keeps its mark). A question
    // changes no plan, so it leaves the plan complete.
    if (!opts?.ask) reopenPlan(this.planFlow(), meta)
    meta = this.store.getSession(sessionId) ?? meta
    // Zeron unarchive-on-send: a message into an archived thread revives it.
    if (meta.archived) {
      const next = this.store.updateSession(sessionId, { archived: false })
      if (next) {
        meta = next
        this.notifyMeta(next)
        // A long thread's cold rows and index rows are cleared behind the flip (cold.ts).
        this.coldMover?.kick()
      }
    }
    // Typed goal control: codex parses no slash commands, so `/goal …` on
    // a codex thread routes to the goal RPCs instead of a turn (claude
    // runs /goal natively — it passes through as a normal message). The
    // typed text is not logged; the harness's goal event is the record.
    if (meta.provider === 'codex') {
      const goalCmd = /^\/goal(?:\s+([\s\S]+))?$/.exec(text.trim())
      if (goalCmd) {
        const condition = goalCmd[1]?.trim()
        if (condition && condition.toLowerCase() !== 'clear') {
          await this.setGoal(sessionId, condition)
        } else {
          await this.clearGoal(sessionId)
        }
        this.spans.drop(sessionId)
        return
      }
    }
    const switched = await this.applyRunSettings(sessionId, meta, opts)
    if (this.closed) return
    meta = switched.meta
    const handoff = switched.handoff || this.lostNativeHandoff(meta)
    // A thread whose model, effort, pin or account moved since its harness
    // spawned (a tune on a watching thread, a failover) boots fresh for this
    // turn; a steer into a live turn keeps its stream.
    const at = this.store.getSession(sessionId)?.status
    if (at !== 'running' && at !== 'starting' && at !== 'waiting') await this.rebootIfStale(sessionId)
    if (this.closed) return
    // The visible transcript carries only what the user typed; thread-type
    // preambles ride along on the first message, provider-agnostic.
    const first = opts?.echoed ? opts.echoed.first : !this.store.hasUserText(sessionId)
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
    const stamp = !first ? null : opts?.echoed ? this.store.firstUserPreamble(sessionId) : this.firstStamp(meta, text, { ...opts, ...(successor ? { successor: successor.block } : {}) })
    // What the user sees moves NOW: the user row and a 'starting' status
    // land before the harness boots and before the undo baseline is taken,
    // so busySince anchors to the send and the header chip goes live at
    // once. A message that waited minutes here once sat behind a slow
    // checkpoint status on the store's per-session chain.
    if (!opts?.echoed) this.storeUserRow(sessionId, meta, text, first ? stamp : undefined, opts, onStored)
    // The old master is archived once its successor's first message is on record, when its batch has closed.
    this.archiveFollowed(successor)
    // The queue (scheduler.ts) holds a send here for two reasons: a first
    // message on a thread that opted in (`queue: true`, or a master's
    // child) whose `after` sibling has not settled, and the running cap
    // (admission.ts) for any send that needs a harness not there (a thread
    // whose create found no slot, one whose handle the idle sweep dropped);
    // a thread with a harness up already holds its slot. The user row and
    // its stamp are stored exactly as a held-back boot stores them; the
    // message waits at the front of the queue and `startQueued` sends it.
    const harness = this.handles.has(sessionId) || this.starting.has(sessionId)
    if (!opts?.echoed && this.scheduler.admit(meta, { first, optIn: this.wantsQueue(meta), harness }) === 'queue') {
      this.spans.drop(sessionId)
      this.queueOptIn.delete(sessionId)
      this.append(sessionId, { type: 'status', status: 'queued' })
      this.queueAdd(sessionId, text, { ...opts, echoed: { first } }, true)
      if (opts?.steerId) this.stampSteer(sessionId, opts.steerId, 'queued')
      this.scheduler.schedule()
      return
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
    const retry: QueuedSendOpts = { ...opts, echoed: { first } }
    let handle: DriverHandle
    const hadHandle = this.handles.has(sessionId)
    const steerId = opts?.steerId
    const handleAt = performance.now()
    try {
      handle = await this.handleFor(sessionId)
      this.spans.handleWait(sessionId, performance.now() - handleAt)
    } catch (err) {
      this.spans.drop(sessionId)
      if (this.closed) return
      // The person stopped the thread while it booted: the rows are written
      // and the message stays on the transcript, undelivered.
      if (err instanceof BootStopped) {
        if (steerId) this.stampSteer(sessionId, steerId, 'failed', { reason: 'the thread was stopped before its harness started' })
        return
      }
      if (steerId) this.stampSteer(sessionId, steerId, 'failed', { reason: `the harness did not start: ${err instanceof Error ? err.message : String(err)}` })
      // The harness never started — a missing binary, a logged-out CLI.
      // handleFor has already put the reason on the transcript; hold the
      // message at the front of the queue instead of dropping it, so once
      // the cause is fixed the thread runs what the user actually asked for
      // rather than an empty continue.
      this.queueAdd(sessionId, text, retry, true)
      return
    }
    if (this.closed) return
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
    if (this.closed) return
    // What the harness reads of the person's words: a steer in its tag, a question in its own (notesPrompts.ts).
    // A thread's words to this one (its master's, its parent's) go in a tag that says whose they are (threadWord.ts);
    // a first message is the brief itself and needs none.
    const from = first ? null : this.wordFrom(meta, opts?.by)
    const said = opts?.steer
      ? wrapSteer(text, opts.ask)
      : opts?.ask
        ? wrapAsk(text)
        : from
          ? wrapThreadWord(text, from, status === 'running' || status === 'starting' || status === 'waiting')
          : text
    // A kickoff that waited in the queue is sent with the block it was stamped with. Its master's rules
    // may have changed since: what changed is read after that block and before the task, never ahead of it.
    const since = first && stamp ? this.masterRules.sinceStamp(sessionId) : ''
    const opening = stamp && since ? { ...stamp, text: `${stamp.text}\n\n${since}` } : stamp
    let out = opening ? (sessionScopeOf(meta) === 'work' ? composeWorkPreambled(opening, said) : composePreambled(opening, said)) : said
    // A retyped thread re-instructs on its next message: the new type's
    // preamble rides along once, prefaced so the model knows it replaces
    // the instructions the thread opened with.
    const retyped = !first && this.store.getRetyped(sessionId)
    if (retyped) this.store.setRetyped(sessionId, false)
    if (first || retyped) {
      // The workspace's design system, where it names one: a prototype builds from it, a build reads its one line.
      const parts = [threadPreamble(meta, meta.parentId ? undefined : { designSystem: this.designSystemOf(meta) })]
      // COMPUTER_MECHANICS, as its own part, for every codex and Muse thread that has the tools,
      // whatever its type (a subagent's threadPreamble is null); claude and agy read it in their system prompt
      const own = !mechanicsInSystemPrompt(meta.provider)
      if (own) parts.push(computerMechanicsFor(meta))
      // A Codex or Muse master reads the master block here; claude and agy read it in their system prompt.
      if (own && isMasterSession(meta)) parts.push(masterMechanicsFor(meta))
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
        const planner = plannerOf(this.store.listSessions(), meta, (x) => this.workspaceIdOf(x))
        const planNotes = planner ? this.notes.textFor(planner.id) : null
        if (planner && planNotes) parts.push(notesForPlanHandoff(planNotes, planner.title))
      }
      const preamble = parts.filter(Boolean).join('\n\n')
      // The preamble carried the away mechanics (and the block, while away is on).
      if (preamble.includes(AWAY_MECHANICS)) this.awayToldAs.set(sessionId, this.awayFor(sessionId))
      if (preamble) {
        const note = retyped
          ? `The user CHANGED this thread's type mid-conversation. The instructions below REPLACE the ones this thread opened with — earlier turns may follow the old shape; from this message on, follow these.\n\n`
          : ''
        out = `<thread-instructions>\n${note}${preamble}\n</thread-instructions>\n\n${out}`
      }
      // Shared context (M8): root project threads open knowing the project —
      // the journal, the sibling transcripts, the journal-append contract.
      if (first && !meta.parentId && meta.projectId) {
        const project = this.store.getProject(meta.projectId)
        if (project) {
          const ws = this.store.listWorkspaces().find((w) => w.id === project.workspaceId)
          const ctx = projectContext(
            meta,
            project,
            ws?.name ?? null,
            this.store.sessionsOfProject(meta.projectId),
            this.reportsRootFor(meta)
          )
          out = `${ctx}\n\n${out}`
        }
      }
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
    const command = isCompactCommand(text)
    try {
      // /compact is the command alone: the held lines (and the reports they carry) wait for the turn after it.
      const lead = first && !command ? await this.firstNoticeOf(sessionId) : null
      const notices = command ? '' : [lead, this.takeNotices(sessionId)].filter(Boolean).join('\n\n')
      if (notices) out = `${notices}\n\n${out}`
      if (!command) carried = this.takeCarried(sessionId)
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
        if (this.closed) return
        if (foreign) {
          out = await foreignReference(out, tokens, ref.name, foreign, here?.cwd ?? null)
          continue
        }
        const refMeta = this.store.getSession(ref.sessionId!)
        if (!refMeta) continue
        const refProject = refMeta.projectId ? this.store.getProject(refMeta.projectId) : null
        if (here) {
          const rel = await writeThreadDigest(this, refMeta, here.cwd)
          out = replaceTokens(out, tokens, `@${rel} (thread "${refMeta.title}"${refProject ? ` from project "${refProject.name}"` : ''})`)
        } else {
          // The rows the cap keeps, read from the log's end; never the whole log.
          let digest = threadDigestTail(this, refMeta, INLINE_DIGEST_MAX_CHARS)
          if (digest.length > INLINE_DIGEST_MAX_CHARS) {
            digest = `_[earlier turns trimmed]_\n\n…${digest.slice(-INLINE_DIGEST_MAX_CHARS)}`
          }
          out = inlineReference(out, tokens, refMeta.title, digest)
        }
      }
      this.spans.mark(sessionId, 'prepared')
      // Thread references are resolved above; appshots expand into the plain
      // image + text-file pair every harness understands (the persisted event
      // keeps the appshot itself, so the transcript renders the chip).
      const sendAttachments = attachments
        ?.filter((a) => a.kind !== 'thread')
        .flatMap((a) => {
          if (a.kind !== 'appshot') return [a]
          const shot: Attachment = {
            path: a.path,
            name: a.name,
            mime: a.mime ?? 'image/jpeg',
            kind: 'image'
          }
          return a.textPath
            ? [shot, { path: a.textPath, name: `${a.name} (window text)`, kind: 'file' as const }]
            : [shot]
        })
      // A message into a live turn is in it only if the harness says so and the turn is still the one it was sent into.
      const midTurn = status === 'running' || status === 'waiting'
      let inTurn = midTurn && handle === heldAtEntry
      const steer = steerId ? { steerId, notInTurn: () => (inTurn = false) } : undefined
      this.spans.handoff(sessionId, !!this.limits && (meta.provider === 'claude' || meta.provider === 'codex'))
      // /compact runs as the command: Claude's CLI reads it leading the
      // message, with any instructions after it; Codex is asked to compact
      // (it takes no instructions). Muse's compaction opens no turn to settle,
      // so it keeps the words as before.
      if (command) out = text.trim()
      const deliver = (h: DriverHandle): Promise<void> =>
        command && meta.provider === 'codex' && h.compact ? h.compact() : h.send(out, sendAttachments, steer)
      // Kept before the harness has it: a Stop while the send is in flight finds it.
      if (steerId && !this.steerWords.has(steerId)) this.steerWords.set(steerId, { sessionId, text, by: opts?.by ?? APP_WROTE, ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}) })
      try {
        await deliver(handle)
        delivered = true
        if (this.closed) return
        this.spans.mark(sessionId, 'delivered')
        inTurn = inTurn && this.steerEra.get(sessionId) === enteredTurn && !this.isTreePaused(sessionId)
        // A steer that did not enter the live turn it was meant for (it opened a turn, missed one, he paused the
        // thread, or its harness was replaced) is read at a turn's first output, and no question is its to settle.
        if (steerId) this.stampSteer(sessionId, steerId, 'sent', { fallback: !handle.confirmsSteers || !inTurn })
        // His message is in the open turn: a question card open over it would hold it unread.
        if (steerId && inTurn && this.hisSteers.has(steerId)) this.pointOpenCards(sessionId, steerId)
        // A message into a live turn is a steer: a wait_for_agent in flight
        // there returns on it (orchestration.ts), whoever sent it.
        if (status === 'running' || status === 'starting' || status === 'waiting') this.resolveSteerWaiters(sessionId, text, opts?.ask, from?.kind)
      } catch (err) {
        if (this.closed) return
        // A steer at a provider that can't take mid-turn input (cursor's
        // process-per-turn) front-queues instead of erroring the composer.
        if (err instanceof Error && err.message.includes('still running')) {
          this.spans.drop(sessionId)
          this.queueAdd(sessionId, text, retry, true)
          if (steerId) this.stampSteer(sessionId, steerId, 'queued')
          return
        }
        // The handle's harness is gone (watchdog recovery, stream death) —
        // boot a fresh one and deliver there; resume keeps the conversation.
        if (err instanceof Error && err.message.includes('harness gone')) {
          await this.dropHandle(sessionId)
          const fresh = await this.handleFor(sessionId).catch((e: unknown) => {
            if (e instanceof BootStopped) return null
            throw e
          })
          if (!fresh) {
            this.spans.drop(sessionId)
            if (steerId) this.stampSteer(sessionId, steerId, 'failed', { reason: 'the thread was stopped before its harness started' })
            return
          }
          await deliver(fresh)
          delivered = true
          if (this.closed) return
          this.spans.mark(sessionId, 'delivered')
          // A fresh harness's own opening message: read at its first output, and no question is its to settle.
          if (steerId) this.stampSteer(sessionId, steerId, 'sent', { fallback: true })
          return
        }
        this.spans.drop(sessionId)
        throw err
      }
    } finally {
      if (!this.closed) {
        if (delivered) this.sentReports(sessionId, carried)
        else this.parkReports(sessionId, carried)
      }
    }
  }

  /** The project preamble a thread's first message carries (projectPreamble.ts); a Work thread's opens with the Work preamble, whatever else applies. */
  private firstStamp(meta: SessionMeta, text: string, opts?: { preamble?: boolean; standing?: EffectiveRules; successor?: string }): PreambleStamp | null {
    return decidePreamble({
      store: this.store,
      // An untitled thread is about to take its title from the first line.
      session: isPlaceholderTitle(meta) ? { ...meta, title: '' } : meta,
      text,
      optOut: opts?.preamble === false,
      work: this.workPreambleOf(meta),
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
  private archiveFollowed(successor: ReturnType<typeof successorAtFirst>): void {
    const id = successor?.archive
    if (id) void this.setArchived(id, true).catch((err: unknown) => console.error(`[successor] archive of ${id} failed:`, err))
    if (successor?.handover) this.store.setSetting(HANDOVER_PREFIX + successor.handover, '1')
  }

  /** What "New master from this…" reads and writes (masterSuccessor.ts). */
  successorDeps(): SuccessorDeps {
    return {
      getSession: (id) => this.store.getSession(id),
      getProject: (id) => this.store.getProject(id),
      listProjects: () => this.store.listProjects(),
      createProject: (workspaceId, name, mode) => this.createProject(workspaceId, name, mode),
      batchRules: (id) => {
        const b = batches()
        return b ? { rules: b.rules(id), stated: b.stated(id) } : null
      },
      setBatchRules: (id, rules) => void batches()?.setRules(id, rules, 'person'),
      batchOpen: (id) => batches()?.open(id) ?? false,
      hasNotes: (id) => !!this.notes.read(id).text.trim(),
      setArchived: (id, archived) => this.setArchived(id, archived),
      getSetting: (key) => this.store.getSetting(key),
      setSetting: (key, value) => this.store.setSetting(key, value)
    }
  }

  /** What the Work modules add to a Work thread's preamble, in module order; set by Work (work/threads.ts). Unset, the fixed head stands alone. */
  workPreambleParts: ((session: SessionMeta) => string[]) | null = null

  /** A Work thread's preamble (work/preamble.ts): the fixed head for its workspace, then the modules' parts. Null for a code thread. */
  private workPreambleOf(meta: SessionMeta): string | null {
    // A marked code thread opens with the link's head (work/preamble.ts linkPreambleHead), whatever else applies.
    if (marked(meta)) {
      const starter = [meta.startedBy, meta.parentId].map((id) => (id ? this.store.getSession(id) : null)).find((s) => !!s)
      return linkPreambleHead({ job: linkedWorkspaceName(this.scopeFacts(), meta.linkFrom!, 'work'), starter: starter?.title ?? null, owner: this.store.getSetting(WORK_OWNER_NAME_SETTING) })
    }
    if (sessionScopeOf(meta) !== 'work') return null
    // A thread with no Work home (work/scope.ts) is told it is outside every workspace: it has no job's accounts.
    const home = workHomeOfSession(this.scopeFacts(), meta)
    const workspace = typeof home === 'string' ? null : home
    const from =
      this.farWorkStarted.has(meta.id) ||
      [meta.parentId, meta.startedBy].some((id) => {
        const s = id ? this.store.getSession(id) : null
        return !!s && sessionScopeOf(s) === 'work'
      })
    let parts: string[] = []
    try {
      parts = this.workPreambleParts?.(meta) ?? []
    } catch (err) {
      console.error(`[work] ${meta.id}: the modules' preamble parts failed; the fixed head goes alone:`, err)
    }
    // A code thread started it across a link: its first paragraph says so (docs/agents/workspace-links.md).
    const fromCode = meta.linkFrom?.by === 'thread' ? linkedWorkspaceName(this.scopeFacts(), meta.linkFrom, 'code') : null
    return workPreamble({ workspace: workspace?.name ?? null, sector: workspace?.sector ?? null, child: from || !!fromCode, owner: this.store.getSetting(WORK_OWNER_NAME_SETTING), folder: meta.provider === 'muse' ? meta.cwd : null, ...(fromCode ? { fromCode } : {}) }, parts)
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
    opts: { attachments?: Attachment[]; newPass?: boolean; steerId?: string; ask?: boolean; by?: UserTextBy } | undefined,
    onStored?: () => void
  ): void {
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
      by: opts?.by ?? APP_WROTE
    })
    if (opts?.steerId && !opts.ask && turnByOf(opts.by) === 'person') this.hisSteers.add(opts.steerId)
    if (stamp === undefined) return
    this.store.flushEvents()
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
    const meta = this.store.getSession(sessionId)
    // Queued: it holds no turn, so a Stop takes it out of the queue, the
    // fleet's Remove from queue. Writing idle here once released its stored
    // first message past `after` and the cap: the Stop started it.
    if (meta?.status === 'queued') {
      // Its start is already in flight: stop it as the boot it is becoming.
      if (this.startingQueued.has(sessionId)) {
        setTimeout(() => void this.interrupt(sessionId).catch(() => {}), 50)
        return
      }
      this.leaveQueue(sessionId)
      return
    }
    if (meta?.status === 'paused') {
      // The pause cut the turn off and its row was dropped (paused takes
      // no error row), so the Stop writes the row a Stop on a running turn
      // gets: the turn closes Stopped, never "Worked for", and a batch
      // child blocks as "was stopped". The row leaves paused first.
      this.stopping.add(sessionId)
      const next = this.store.updateSession(sessionId, {
        status: 'idle',
        busySince: null,
        pausedAt: null,
        frozenActiveElapsed: null
      })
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
      this.stopWatching.add(sessionId)
      await this.dropHandle(sessionId)
      return
    }
    const handle = this.handles.get(sessionId)
    if (handle && !opts.person) {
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
            if (this.steers.get(sessionId)?.has(id)) this.stampSteer(sessionId, id, 'failed', { reason: 'the thread was stopped before it read this' })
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
      // Read and not yet answered: the model is answering it now, and "answer me now" holds for one press.
      // A second press stops, as does any press once it has said something.
      if (unanswered.length && !unread.length && !this.letAnswer.has(sessionId)) {
        this.letAnswer.add(sessionId)
        this.stopping.delete(sessionId)
        return
      }
      this.letAnswer.delete(sessionId)
      const answers = unread.length > 0 && !!handle.interruptHeld
      // A steer waits: the harness drops it with the turn, and the host
      // sends it again as a fresh turn once the stop settles. Nothing else
      // in the queue goes ahead of it while the receipt is on its way.
      if (answers) this.awaitingReceipt.add(sessionId)
      if (unread.length && (await this.keepRunningForSteer(sessionId, unread))) {
        this.awaitingReceipt.delete(sessionId)
        this.stopping.delete(sessionId)
        // The turn may have settled meanwhile, its drain held for the receipt: it moves now.
        this.drainIfSettled(sessionId, false)
        return
      }
      await this.stopHeld(sessionId, handle, unread)
      return
    }
    // The harness is still booting (an eager boot, a send's, a Continue's):
    // there is nothing to interrupt yet, so the stop waits for the handle,
    // which handleFor then puts down instead of handing over.
    if (this.starting.has(sessionId)) {
      this.stopBooting.add(sessionId)
      return
    }
    // No live harness (crashed, disposed, or the app restarted) — nothing is
    // actually running, whatever the persisted status says. Stop must still
    // work: clear the stale status so the UI settles. A question kept open
    // across a restart is dismissed by it, as a live one is.
    if (meta && meta.status !== 'idle' && meta.status !== 'error') {
      if (meta.status === 'waiting') {
        for (const req of this.openQuestions(sessionId)) this.append(sessionId, { type: 'question-resolved', requestId: req.requestId, answers: null })
      }
      this.append(sessionId, { type: 'status', status: 'idle' })
    }
  }

  /** The person's steers the open turn holds: sent and not read, or read with their words still kept. */
  private heldSteers(sessionId: string): HeldSteer[] {
    const out: HeldSteer[] = []
    for (const [id, words] of this.steerWords) {
      if (words.sessionId !== sessionId) continue
      // No stamp yet: handed to the harness and on its way, so as good as sent.
      const state = this.steers.get(sessionId)?.get(id)?.state ?? 'sent'
      if (state === 'sent' || state === 'received') out.push({ id, state, text: words.text, by: words.by, attachments: words.attachments, seenAt: words.seenAt })
    }
    return out
  }

  /** Stop with a steer waiting means "answer me now": the running shell
   *  command or subagent moves to the background (backgroundRunning, floor
   *  0) and the model reads the steer at once; true when one moved. With
   *  nothing to move, the Stop ends the turn and the steer goes again after
   *  it (answerAfterStop). */
  private async keepRunningForSteer(sessionId: string, unread: HeldSteer[]): Promise<boolean> {
    const handle = this.handles.get(sessionId)
    if (!handle?.backgroundCall) return false
    // A command too young for the harness to list as a task (claude: about 3 s in): the steer's own timer moves it at the floor.
    const wait = this.callsInFlight.nextDue(sessionId, Date.now())
    if (wait !== null && wait > 0) {
      const calls = this.callsInFlight.openIds(sessionId)
      this.armSteerMove(sessionId)
      if (this.steerMoveTimers.has(sessionId)) {
        // The harness may still refuse that move: then the call runs on, the steer unread, and the Stop is carried out.
        const check = setTimeout(() => {
          if (this.closed || this.handles.get(sessionId) !== handle) return
          const stillOpen = this.callsInFlight.openIds(sessionId).some((c) => calls.includes(c))
          const stillUnread = unread.some((s) => this.steers.get(sessionId)?.get(s.id)?.state === 'sent')
          if (!stillOpen || !stillUnread) return
          // Carried out directly, never through another move request: one that never answers must not hold the Stop.
          this.stopping.add(sessionId)
          // Every steer unread now, a later one too: the harness drops them all with the turn.
          const left = this.heldSteers(sessionId).filter((s) => s.state === 'sent')
          void this.stopHeld(sessionId, handle, left).catch(() => {})
        }, wait + MOVE_CHECK_MS)
        check.unref?.()
        return true
      }
    }
    return (await this.backgroundRunning(sessionId, { floorMs: 0, again: true })).length > 0
  }

  /** The Stop itself: with steers unread, the harness drops them with the
   *  turn (interruptHeld) and the host sends them again once its receipt
   *  lands; the queue waits 5 s at most for it, and a later one is still
   *  applied. Otherwise a plain interrupt. */
  private async stopHeld(sessionId: string, handle: DriverHandle, unread: HeldSteer[]): Promise<void> {
    if (!unread.length || !handle.interruptHeld) {
      this.awaitingReceipt.delete(sessionId)
      handle.interrupt()
      return
    }
    // Until its receipt is applied, a steer waits on it: no other turn's first output stamps it read.
    for (const s of unread) this.receiptSteers.set(s.id, (this.receiptSteers.get(s.id) ?? 0) + 1)
    this.awaitingReceipt.add(sessionId)
    const receipt = handle.interruptHeld().catch((): string[] => [])
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), RECEIPT_WAIT_MS))
    const cancelled = await Promise.race([receipt, timeout])
    this.awaitingReceipt.delete(sessionId)
    if (cancelled) this.applyReceipt(sessionId, unread, cancelled)
    else {
      this.drainIfSettled(sessionId, false)
      void receipt.then((late) => this.applyReceipt(sessionId, unread, late))
    }
  }

  /** A Stop's receipt landed: the cancelled steers go back (never onto an
   *  archived thread), and if the stop already settled the queue moves. */
  private applyReceipt(sessionId: string, unread: HeldSteer[], cancelled: readonly string[]): void {
    if (this.closed) return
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
    this.answerAfterStop(sessionId, answered)
    this.drainIfSettled(sessionId, answered.length > 0)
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
    const items = steers.map(
      (s): QueuedMessage => ({
        id: nanoid(10),
        text: s.text,
        ts: Date.now(),
        echoed: { first: false },
        steerId: s.id,
        ...(s.by ? { by: s.by } : {}),
        ...(s.attachments?.length ? { attachments: s.attachments } : {})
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
    this.queuedResumes.delete(sessionId)
    const next = this.store.updateSession(sessionId, { archived: true })
    if (next) this.notifyMeta(next)
    this.coldMover?.kick()
  }

  /** A Stop he confirmed as "remove from the queue" (`session.batch`'s `unqueue`): the thread leaves the
   *  queue only while it is still queued with no start in flight, judged and done in this one synchronous
   *  step. One whose start is claimed (`startingQueued`: it still reads queued) or that has started is left
   *  as it is and the call throws why, where a plain Stop would interrupt the turn it is becoming. */
  private leaveQueueOnly(sessionId: string): void {
    const meta = this.store.getSession(sessionId)
    if (!meta || meta.status !== 'queued' || this.startingQueued.has(sessionId)) throw new Error(QUEUE_LEFT_BEHIND)
    // Taken out by hand, as a Stop: the host resumes it no more.
    this.noteHalt([sessionId])
    this.resumer.halted([sessionId])
    this.leaveQueue(sessionId)
  }

  /** User-facing hard Stop ends every active or paused member of the visible
   *  root tree. Agent supervision still uses interrupt() for one child. */
  async stopRun(sessionId: string, opts: { person?: boolean } = {}): Promise<void> {
    await this.stopTree(this.rootSessionOf(sessionId), opts, sessionId)
  }

  /** Stop one thread and what it started (its subagents), never its parent:
   *  a menu's Stop on a subagent, and a master's interrupt_agent on a batch
   *  thread, whose subagents would otherwise report back and wake it. */
  async stopSubtree(sessionId: string, opts: { person?: boolean } = {}): Promise<void> {
    await this.stopTree(sessionId, opts)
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
    this.resumer.halted(this.sessionTree(rootId).map((session) => session.id))
    // His Stop answers a steer on the thread he pressed it on; the rest of the tree stops outright.
    await Promise.allSettled(tree.map((session) => this.interrupt(session.id, session.id === pressed ? opts : {})))
  }

  /** Pause a visible root and every live descendant. State lands before any
   *  provider interrupt, so late callbacks can only observe `paused`. */
  async pauseRun(sessionId: string): Promise<void> {
    const rootId = this.rootSessionOf(sessionId)
    await this.pauseTree(rootId)
    await this.cascadeBatch('pause', rootId)
  }

  private async pauseTree(rootId: string): Promise<void> {
    const tree = this.sessionTree(rootId)
    // A pause is his word on the whole tree, a member at rest on a failure too (a watching master the host was going to resume).
    this.noteHalt(tree.map((session) => session.id))
    this.resumer.halted(tree.map((session) => session.id))
    const live = tree.filter(
      (session) =>
        session.status === 'starting' ||
        session.status === 'running' ||
        session.status === 'waiting'
    )
    if (live.length === 0) return

    const root = tree.find((session) => session.id === rootId)
    const targets = root && !live.some((session) => session.id === rootId) ? [root, ...live] : live
    const now = Date.now()
    for (const session of targets) {
      const frozenActiveElapsed = Math.max(
        0,
        session.busySince === null ? (session.frozenActiveElapsed ?? 0) : now - session.busySince
      )
      this.appendStatus(session.id, 'paused')
      // A message of his the paused turn had not read, or one still on its way, settles no question after this: it is
      // read when the turn goes on (pointAtSteer, pointOpenCards).
      this.steersSettled(session.id)
      this.bumpSteerEra(session.id)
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

    await Promise.allSettled(
      targets.map(async (session) => {
        const handle =
          this.handles.get(session.id) ??
          (await this.starting.get(session.id)?.catch(() => undefined))
        handle?.interrupt()
      })
    )
  }

  /** Resume paused descendants deepest-first. Each session stays paused
   *  until its replacement handle accepts the control send. */
  async resumePausedRun(sessionId: string): Promise<void> {
    const rootId = this.rootSessionOf(sessionId)
    await this.resumeTree(rootId)
    await this.cascadeBatch('resume', rootId)
  }

  /** Pause and Resume on a master reach every root of its batch on this
   *  host, four at a time (sessionBatch.ts); Stop stays per thread. A
   *  child that fails is logged and the rest still move. */
  private async cascadeBatch(action: 'pause' | 'resume', rootId: string): Promise<void> {
    if (!this.isMaster(rootId)) return
    const ids = batchChildIds(this.store.listSessions(), rootId)
    if (ids.length === 0) {
      await batches()?.cascade(rootId, action)
      return
    }
    const result = await runSessionBatch(action, ids, {
      rootOf: (id) => this.rootSessionOf(id),
      run: (what, id) => (what === 'pause' ? this.pauseTree(id) : this.resumeTree(id))
    })
    for (const f of result.failed) console.log(`[master] ${action} of batch thread ${f.sessionId} failed: ${f.error}`)
    // The batch's threads on other hosts follow over their links (batch.ts cascade).
    await batches()?.cascade(rootId, action)
  }

  private async resumeTree(rootId: string): Promise<void> {
    const tree = this.sessionTree(rootId)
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
      try {
        await this.resumePausedSession(session.id)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, `failed to resume ${failures.length} paused session(s)`)
    }
  }

  private async resumePausedSession(sessionId: string): Promise<void> {
    const before = this.store.getSession(sessionId)
    if (!before || before.status !== 'paused') return
    const frozen = Math.max(0, before.frozenActiveElapsed ?? 0)
    await this.dropHandle(sessionId)
    void this.armBaseline(sessionId)
    const handle = await this.handleFor(sessionId)
    await handle.send(
      '<continue-paused-run>\nThe user paused this turn and has now continued it. Inspect your task list and your last actions, then continue the interrupted work exactly where you left off. Do not restart completed work.\n</continue-paused-run>'
    )
    const now = Date.now()
    this.appendStatus(sessionId, 'running')
    const next = this.store.updateSession(sessionId, {
      status: 'running',
      busySince: now - frozen,
      pausedAt: null,
      frozenActiveElapsed: null
    })
    this.recordMidTurn(sessionId, now)
    this.lastActivity.set(sessionId, now)
    if (next) this.notifyMeta(next)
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
    await this.goalCall(sessionId, (h) => {
      if (!h.compact) throw new Error('this provider cannot compact')
      return h.compact()
    })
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
    // Nobody is there to answer: allowed at once (denied for a computer act
    // that spends money, and for what a Work thread may not do without the
    // owner: awayVerdict), one quiet row says what was decided. No card.
    // Only this thread's own kind's switch counts (awayFor). Full access
    // allows what Away allows, with no row: its tools run unasked anyway;
    // what Away would deny still asks him as a card (askDecider, decideAsk).
    const decider = this.askDecider(sessionId)
    const decided = decideAsk(decider, !req.awayDenies && this.awayAllows(sessionId, req.toolName) ? 'allow' : 'deny')
    if (decider === 'away') {
      const allow = decided === 'allow'
      this.awayNotice(sessionId, allow ? 'allowed' : 'approval', approvalLine(req.toolName, req.input, req.title))
      return Promise.resolve(allow)
    }
    if (decided === 'allow') return Promise.resolve(true)
    const requestId = req.requestId ?? `a-${nanoid(8)}`
    let pending = this.pendingApprovals.get(sessionId)
    if (!pending) {
      pending = new Map()
      this.pendingApprovals.set(sessionId, pending)
    }
    const map = pending
    const toolKey = `${sessionId}\0${requestId}`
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

  /** True when the card was settled: a live harness took the answer, or the stale card was resolved here. */
  async answer(sessionId: string, requestId: string, answers: string[][] | null): Promise<boolean> {
    if (this.handles.get(sessionId)?.answer?.(requestId, answers)) return true
    // Stale request: settle the card, then deliver the answers as an
    // ordinary message so the model still receives the decisions.
    // A message already took this card and the driver's resolved row is on its way: nothing settles it twice.
    if (this.answeredInMessage.get(sessionId)?.has(requestId)) return false
    // The question the thread waits on now first: a later harness may have used an id an older row resolved.
    const req = this.openQuestions(sessionId).find((open) => open.requestId === requestId) ?? this.unresolvedRequest(sessionId, requestId, 'question')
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

  /** The cards of a thread's own wait, questions and approvals: asked since its last turn ended, none resolved since, read in order. */
  private openCards(sessionId: string): Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>[] {
    const open = new Map<string, Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>>()
    for (const { event } of this.store.lastEvents(sessionId, AWAY_SWEEP_ROWS)) {
      if (event.type === 'question-request' || event.type === 'approval-request') open.set(event.requestId, event)
      else if (event.type === 'question-resolved' || event.type === 'approval-resolved') open.delete(event.requestId)
      else if (event.type === 'turn-complete' || (event.type === 'status' && TURN_OVER.has(event.status))) open.clear()
    }
    return [...open.values()]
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
    opts: { by?: UserTextBy; steerId?: string; files?: boolean; ask?: boolean; provider?: string | null; model?: string | null }
  ): 'answered' | 'steer' | 'stale' | null {
    // An Ask is a question of his own, never an answer: it waits its turn behind the card, as before.
    if (opts.ask || turnByOf(opts.by) !== 'person' || (!text.trim() && !opts.files)) return null
    const meta = this.store.getSession(sessionId)
    if (meta?.status !== 'waiting' || this.isTreePaused(sessionId)) return null
    if (meta.provider === 'codex' && /^\/goal(\s|$)/.test(text.trim())) return null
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
    this.append(sessionId, { type: 'user-text', text, steerId, by: opts.by })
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
    const handle = this.handles.get(sessionId)
    // Every question is taken before any driver hears: one that resolves at once must find its mark.
    const marks = this.answeredInMessage.get(sessionId) ?? new Set<string>()
    this.answeredInMessage.set(sessionId, marks)
    for (const req of open) marks.add(req.requestId)
    let live = false
    for (const req of open) {
      const answers = req.questions.map(() => [words])
      if (handle?.answer?.(req.requestId, answers)) {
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
    const rows = this.store.eventsAfter(sessionId, 0)
    const resolved = kind === 'question' ? 'question-resolved' : 'approval-resolved'
    if (rows.some((r) => r.event.type === resolved && r.event.requestId === requestId)) return null
    const reqType = kind === 'question' ? 'question-request' : 'approval-request'
    const req = rows.find(
      (r) => r.event.type === reqType && (r.event as { requestId?: string }).requestId === requestId
    )
    return req
      ? (req.event as Extract<AgentEvent, { type: 'question-request' | 'approval-request' }>)
      : null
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
   *  next send boots the harness fresh (resume keeps the conversation).
   *  Mid-turn the drop waits for the turn to settle, so the stream is not
   *  cut. A model of another provider is left to send(), which switches
   *  the harness with a transcript handoff; the same provider's model
   *  lands now, so the thread's account re-picks for it at once. */
  async tune(
    sessionId: string,
    patch: { fast?: boolean; ultrafast?: boolean; context1m?: boolean; model?: string },
    /** `hold`: the caller continues the thread itself, so what parked waits for that send.
     *  `still`: asked once the old harness is down, right before the row changes; false changes nothing. */
    opts: { hold?: boolean; still?: () => boolean } = {}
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
    // Nothing moves (the card's continue already landed the model): no reboot owed.
    const changed = modelChanged || (Object.keys(rest) as (keyof typeof rest)[]).some((k) => rest[k] !== undefined && meta[k] !== rest[k])
    if (!changed) return
    if (LIVE_STATUSES.has(meta.status)) this.pendingReboot.add(sessionId)
    else await this.dropHandle(sessionId)
    if (opts.still && !opts.still()) return
    const next = this.store.updateSession(sessionId, modelChanged ? { ...rest, model } : rest)
    if (next) this.notifyMeta(next)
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
    const standing = threadRules?.standing ?? this.store.getSession(sessionId)?.threadRules?.standing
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
      // The project plan is one file per project, whatever thread writes it.
      patch.planPath = projectPlanPathFor(meta.cwd)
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

  /** Live context usage from the session's harness, if it can report it. */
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
      return null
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

  async setArchived(sessionId: string, archived: boolean): Promise<void> {
    // Archiving a running thread is a Stop: the harness and every live
    // subagent get interrupted — dropHandle alone only mutes the handle,
    // leaving the turn (and the fleet) working on a shelved thread.
    if (archived) {
      await this.stopTree(sessionId)
      await this.dropHandle(sessionId, { orphan: true })
    }
    if (!archived) await this.warmForUnarchive(sessionId)
    const next = this.store.updateSession(sessionId, { archived })
    if (next) this.notifyMeta(next)
    // Its rows leave the hot file in the background; an unarchive moved
    // them back inside updateSession, before anything reads the thread,
    // and a long thread left its cold rows for the mover to clear.
    this.coldMover?.kick()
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
  moveBlocker(rootId: string): string | null {
    const tree = this.sessionTree(rootId)
    if (tree.length === 0) return `unknown session: ${rootId}`
    for (const s of tree) {
      const who = s.id === rootId ? 'the thread' : `its subagent "${s.title}"`
      if (LIVE_STATUSES.has(s.status) || this.starting.has(s.id)) return `${who} is working; stop it or wait for it to finish`
      if (s.status === 'paused') return `${who} is paused; stop it first`
      if (this.pendingApprovals.get(s.id)?.size) return `${who} is waiting on an approval`
      if (this.queues.get(s.id)?.length) return `${who} has queued messages`
      if (this.pendingReports.get(s.id)?.length || this.passActive.has(s.id) || this.passPending.has(s.id) || this.draining.has(s.id))
        return `${who} is still settling its last turn`
      if (this.store.movingTo(s.id)) return 'the thread is already moving'
      // A prototype's looks are a row and pictures of this host that no move carries: the thread stays where he can see them.
      if (this.store.getSetting(looksRowKey(s.id))) return `${who} has pinned looks, and looks stay on the computer that pinned them`
    }
    return null
  }

  /** The subtree's ids, root first, as the registry sees them. */
  treeIds(rootId: string): string[] {
    return this.sessionTree(rootId).map((s) => s.id)
  }

  /**
   * Work's say on a move (work/peer.ts sets it). A Work thread keeps its
   * scope across a move, so it goes only to a host that will keep it one:
   * `refusal` asks the destination, which a build from before Work cannot
   * answer, and `thaw` lifts the freeze of a move this registry refused.
   * Unset (Work's part did not start), no Work thread moves.
   */
  workMove: { refusal(to: string, root: SessionMeta): Promise<string | null>; thaw(ids: string[]): void } | null = null

  /** Check the subtree is at rest and freeze it toward `to` in the same tick,
   *  then let go of its idle harnesses (a frozen thread spawns none). A tree
   *  with a Work thread in it is frozen, then asked about: the destination
   *  must say it keeps Work threads, or the freeze lifts and the move is
   *  refused by name. An older host would otherwise take the rows, drop the
   *  `scope` column it lacks, and run the thread as a code thread. */
  async freezeForMove(rootId: string, freeze: (ids: string[]) => void): Promise<string[]> {
    const blocker = this.moveBlocker(rootId)
    if (blocker) throw new Error(blocker)
    const tree = this.sessionTree(rootId)
    const ids = tree.map((s) => s.id)
    // A marked code thread stays on its host: another host's build might not keep its fence (docs/agents/workspace-links.md).
    if (tree.some((s) => marked(s))) throw new WorkRefused("refused: a thread a job's thread started stays on its host; the thread stays here.")
    const work = tree.some((s) => sessionScopeOf(s) === 'work')
    const gate = this.workMove
    if (work && !gate) throw new WorkRefused('refused: this host cannot check that the other host keeps a Work thread a Work thread; the thread stays here.')
    freeze(ids)
    if (work && gate) {
      const to = this.store.movingTo(rootId)
      let refusal: string | null
      try {
        refusal = to ? await gate.refusal(to, tree[0]) : 'the move names no host'
      } catch (err) {
        refusal = err instanceof Error ? err.message : String(err)
      }
      if (refusal) {
        gate.thaw(ids)
        this.thawed(ids)
        throw new WorkRefused(`refused: this Work thread stays here: ${refusal}`)
      }
    }
    for (const id of ids) await this.dropHandle(id)
    return ids
  }

  /** The thread left for `to`: forget it here the way delete() does, and
   *  tell clients where it went before they hear it was removed. */
  async departed(rootId: string, ids: string[], to: string): Promise<void> {
    for (const id of ids) {
      await this.dropHandle(id)
      this.queues.delete(id)
      this.passPending.delete(id)
      this.passActive.delete(id)
      this.stopping.delete(id)
      this.stopBooting.delete(id)
      this.pendingReboot.delete(id)
      this.pendingApprovals.delete(id)
      this.lastActivity.delete(id)
      this.activities.delete(id)
      this.phases.delete(id)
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
    for (const l of this.movedListeners) l(rootId, ids, to)
    for (const l of this.removedListeners) l(ids)
    for (const id of ids) this.subscribers.delete(id)
  }

  /** A thread landed here from another host: load its folds and announce it. */
  arrived(ids: string[]): void {
    for (const id of ids) {
      const fold = this.store.getFold(id)
      if (fold) this.folds.set(id, fold)
      else this.folds.delete(id)
      this.todoFolds.delete(id)
      this.warming.delete(id)
      const meta = this.store.getSession(id)
      if (meta?.context) this.liveContexts.set(id, meta.context)
    }
    for (const id of ids) {
      const meta = this.store.getSession(id)
      if (meta) this.notifyMeta(meta)
    }
  }

  /** A freeze lifted with the thread still here: clients see it as it was. */
  thawed(ids: string[]): void {
    for (const id of ids) {
      const meta = this.store.getSession(id)
      if (meta) this.notifyMeta(meta)
    }
  }

  onMoved(listener: MovedListener): () => void {
    this.movedListeners.add(listener)
    return () => this.movedListeners.delete(listener)
  }

  async delete(sessionId: string): Promise<void> {
    // Same Stop-first rule as archive: interrupt the whole subtree while
    // the rows still exist, so no harness keeps executing (or spawning)
    // against a thread that is about to be gone.
    await this.stopTree(sessionId)
    this.queues.delete(sessionId)
    this.passPending.delete(sessionId)
    this.passActive.delete(sessionId)
    const all = this.store.listSessions()
    const root = all.find((s) => s.id === sessionId)
    const ids = this.store.deleteSessionTree(sessionId)
    this.store.clearResumeAfterBoot(ids)
    this.store.setSetting(masterDeclinedKey(sessionId), null)
    // A successor deleted before its first message leaves no pick for a later thread of the same id.
    this.store.setSetting(SUCCESSOR_PREFIX + sessionId, null)
    this.store.setSetting(HANDOVER_PREFIX + sessionId, null)
    for (const id of ids) {
      await this.dropHandle(id)
      this.stopping.delete(id)
      this.stopBooting.delete(id)
      this.pendingReboot.delete(id)
      this.pendingApprovals.delete(id)
      this.subscribers.delete(id)
      this.lastActivity.delete(id)
      this.activities.delete(id)
      this.phases.delete(id)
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
      this.boundLines.delete(id)
      this.notesReminded.delete(id)
      this.turnCommitted.delete(id)
      this.turnNoted.delete(id)
      this.notesDue.delete(id)
      this.notesReminderSent.delete(id)
      this.lastNotesAt.delete(id)
      this.lastNotesReminderAt.delete(id)
      this.notesStreaks.delete(id)
      this.notedDecisions.delete(id)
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
    for (const l of this.removedListeners) l(ids)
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
    reason?: string,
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
          reason,
          run,
          target.id === sessionId && opts?.compactFirst === true,
          opts?.still,
          opts?.holding?.has(target.id) === true,
          asked.get(target.id)
        )
        if (sent) nudged.push(target.id)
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
    const roots = this.list().filter(
      (session) => !session.parentId && !session.archived && session.treeCanContinue
    )
    return this.runRootBatch(roots, (root) => {
      // A Continue of every tree: a host resume in flight sends nothing after it.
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
    return this.runRootBatch(roots, (root) => this.resumePausedRun(root.id))
  }

  /** One action over the given threads (each through its root, once), at
   *  most four calls in flight, every id answered: the menus' Pause all,
   *  Resume all, Stop all and Archive done. Resume covers a paused tree;
   *  Stop interrupts a running or waiting one; Archive stops first, as a
   *  single archive does. `cleanup` also runs `resourceCleanup` after each
   *  archive when a host has one. */
  async batch(
    action: SessionBatchAction,
    ids: readonly string[],
    options: { cleanup?: boolean; owner?: boolean } = {}
  ): Promise<SessionBatchResult> {
    if (action === 'continueLimit' || action === 'continueAsFallback') return this.batchStops(ids, action === 'continueAsFallback', { owner: options.owner ?? true })
    return runSessionBatch(action, ids, {
      rootOf: (id) => this.rootSessionOf(id),
      run: (what, rootId) => {
        switch (what) {
          case 'pause':
            return this.pauseRun(rootId)
          case 'resume':
            return this.resumePausedRun(rootId)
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
      },
      cleanup: this.resourceCleanup ?? undefined
    }, options)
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
   *  a usage limit go on, as they are or, the Fable ones, as Opus 5.5 at the effort and context they had. Answers
   *  each thread given: null when its harness accepted the nudge, else why not.
   *  The host judges again what the strip showed, since a press can be stale. Resume all takes a thread only while
   *  its model has room the host can vouch for; Resume as Opus only a Fable thread, while Fable has none and
   *  Opus 5.5 has some. Both are asked again before the model is changed, before the harness boots and before the
   *  nudge. The threads are judged and claimed in one step, before anything is awaited, and the claim is the
   *  continue queue itself (`holdingNudge`), held through the move, the nudge and the undoing: no other continue
   *  of a thread, his own Continue or another press, runs between them, and a tree the host is resuming itself is
   *  left to it. A press is a Continue for the threads it takes, and for no other: those stops are his now and off
   *  the resumer's hands (a sibling or a child he did not pick keeps the resume the host owes it), and his own
   *  press starts the night's count over.
   *  His Stop or Pause during the press ends it: nothing more is changed or sent (`haltsOf`), and so does a change
   *  of the thread's model from elsewhere. A thread moved to Opus 5.5 whose nudge did not go out is moved back to
   *  the model it had and shows the limit it was stopped on again, even where a failed boot left an error of its
   *  own; that stop stays his, as any stop his Continue took, so the host never resumes it behind a Stop.
   *  "Resumed on Opus 5.5" is written only for a nudge that went. */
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
      return this.canFallBack(asWas) ? null : 'Opus 5.5 has no room now'
    }
    const refusalOf = (id: string): string | null => {
      const meta = this.row(id)
      if (!meta || meta.archived || !this.canContinueError(meta) || stopWhyOf(this.folds.get(id)?.failure) !== 'limit') return 'not stopped on a usage limit'
      if (hostResuming || this.nudging.has(id)) return 'already resuming'
      if (this.haltsOf(id) !== askedOf(id)) return 'stopped since the press'
      return roomRefusal(meta, meta.model)
    }
    for (const id of given) out.set(id, refusalOf(id))
    const picked = given.filter((id) => out.get(id) === null)
    if (picked.length === 0) return out
    // Judged and claimed with nothing awaited between: from here to the end no other continue of these threads runs.
    await this.holdingNudge(picked, async () => {
      if (by.owner) this.resumer.heard(rootId)
      this.resumer.halted(picked)
      // The stop each continue is for, and the thread as it stood: a newer failure is a new stop, and nothing more of
      // this press touches it.
      const before = new Map(
        picked.map((id) => [id, { gen: this.failureGen.get(id) ?? 0, halts: askedOf(id), model: this.row(id)?.model ?? null, failure: this.folds.get(id)?.failure ?? null }])
      )
      /** No newer failure owns the thread. */
      const sameStop = (id: string): boolean => (this.failureGen.get(id) ?? 0) === before.get(id)?.gen
      /** The stop is the one pressed and he has not stopped or paused the thread since. */
      const same = (id: string): boolean => !this.closed && sameStop(id) && this.haltsOf(id) === before.get(id)?.halts
      const moved = new Set<string>()
      /** `same`, the thread is here on the model this press expects, and the way on is still open, by the model it had. */
      const open = (id: string): boolean => {
        const meta = this.row(id)
        if (!same(id) || !meta || meta.archived) return false
        // A model changed from elsewhere is no thread this press judged: it goes no further.
        if (meta.model !== (moved.has(id) ? FABLE_FALLBACK_MODEL : before.get(id)?.model)) return false
        return roomRefusal(meta, before.get(id)?.model) === null
      }
      const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
      // A thread whose move to Opus 5.5 itself failed is answered so, and is no part of the continue.
      const going: string[] = []
      for (const id of picked) {
        // `tune` asks once, right before it changes the row: a yes there is this press's own move, and nothing else is.
        let committed = false
        const move = fallback ? this.tune(id, { model: FABLE_FALLBACK_MODEL }, { hold: true, still: () => (committed = open(id)) }) : Promise.resolve()
        await move.then(
          () => {
            if (committed) moved.add(id)
            going.push(id)
          },
          (error: unknown) => out.set(id, words(error))
        )
      }
      const threw = new Map<string, string>()
      // The threads whose harness accepted the nudge: `continueRun`'s answer, or what rides on its throw.
      const sent = new Set(
        await this.continueRun(rootId, fallback ? resumeReason('fallback', null) : undefined, undefined, {
          only: new Set(going),
          holding: new Set(going),
          asked,
          // Once moved, the thread must also have room where it now is.
          still: (id) => open(id) && (!fallback || this.roomNow(this.row(id) ?? ({} as SessionMeta)) === true),
          failed: (id, error) => threw.set(id, words(error))
        }).catch((error: unknown) => (error as { nudged?: string[] }).nudged ?? [])
      )
      for (const id of going) {
        const meta = this.row(id)
        // On Opus 5.5 by this press's own move: a model he chose himself meanwhile is his, and is left alone.
        const onOpus = moved.has(id) && meta?.model === FABLE_FALLBACK_MODEL
        if (sent.has(id)) {
          if (onOpus) this.append(id, { type: 'notice', kind: 'limit', message: RESUMED_ON_OPUS_WORDS })
          continue
        }
        out.set(id, threw.get(id) ?? 'the thread moved on before it could resume')
        // A turn of the thread's own started meanwhile (his message): it is working where it is, and is left there.
        if (!onOpus || !meta || (LIVE_STATUSES.has(meta.status) && meta.status !== 'watching')) continue
        // No nudge went: the move is undone. Where a failed boot left an error of its own in the limit's place, the
        // thread is on Fable again and Fable is still out, so its row says the limit once more. That stop is his, as
        // the one his press took: the host resumes it no more, least of all behind a Stop that came meanwhile.
        // Asked again once the Opus harness is down, right before the row is written: a model he picked meanwhile stands.
        const was = before.get(id)
        if (was?.model) await this.tune(id, { model: was.model }, { hold: true, still: () => this.row(id)?.model === FABLE_FALLBACK_MODEL }).catch(() => {})
        if (!sameStop(id) && was?.failure && !meta.archived) {
          const { resume: _resume, ...failure } = was.failure
          this.append(id, { type: 'error', message: failure.summary, failure })
          this.resumer.halted([id])
        }
      }
    })
    return out
  }

  /** Releases what an archived thread held (worktree, simulator, …); set
   *  by the server when the host has such a thing, else null and the
   *  batch's `cleanup` is a no-op. */
  resourceCleanup: ((sessionId: string) => Promise<void>) | null = null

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
    return transcriptHandoff(this.store.eventsAfter(meta.id, 0))
  }

  /** The driver's harness had no transcript for the native id it was asked
   *  to resume (the thread's history moved here from another machine, or
   *  the CLI's store was purged); the id is forgotten. The failed turn
   *  is still settling (its result, then the stream's own error); once the
   *  status is at rest, boot fresh and continue — lostNativeHandoff replays
   *  the thread's transcript, so the last user message gets its answer. */
  private async recoverLostNativeSession(sessionId: string): Promise<void> {
    for (let i = 0; i < 40; i++) {
      if (this.closed) return
      const meta = this.store.getSession(sessionId)
      if (!meta) return
      if (!LIVE_STATUSES.has(meta.status)) break
      await new Promise<void>((resolve): void => void setTimeout(resolve, 250))
    }
    try {
      if (this.closed) return
      await this.continueErroredSession(
        sessionId,
        false,
        "this host having no transcript for the thread's native session (its history moved here from another machine); the conversation so far is replayed above, so answer its last user message"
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
    asked = this.haltsOf(sessionId)
  ): Promise<boolean> {
    // A Stop or a Pause that lands after this continue was asked for ends it, whether it is booting or still waiting
    // its turn: nothing is sent against his word.
    const live = (id: string): boolean => this.haltsOf(sessionId) === asked && (still?.(id) ?? true)
    if (holding) return this.continueErroredOnce(sessionId, restartedDescendants, reason, run, compactFirst, live)
    // One continue of a thread at a time, whoever asks: the Continue button, a fleet press, the limits strip, the
    // host's own resume. A second one waits for the first, then goes only if the failure still shows: where the
    // first nudged the thread, a second nudge would be a second turn; where the first stood down (a host resume
    // his Continue took over), the second is the one that goes.
    return this.holdingNudge([sessionId], (waited) => {
      if (waited && !this.storedContinuableError(sessionId)) return Promise.resolve(false)
      return this.continueErroredOnce(sessionId, restartedDescendants, reason, run, compactFirst, live)
    })
  }

  /** How many times he has stopped or paused each thread (`interrupt`, `stopTree`, `pauseTree`): a continue reads
   *  it when it is asked for and again before it boots and before it nudges. */
  private readonly halts = new Map<string, number>()
  private haltsOf(sessionId: string): number {
    return this.halts.get(sessionId) ?? 0
  }
  private noteHalt(sessionIds: readonly string[]): void {
    for (const id of sessionIds) this.halts.set(id, this.haltsOf(id) + 1)
  }

  /** The work each thread's continue is doing now: booting, nudging, and for the limits strip's press the move to
   *  another model and its undoing (`continueErroredSession`, `continueStops`). */
  private readonly nudging = new Map<string, Promise<void>>()

  /** Hold these threads' place in the continue queue while `run` works on them: whatever was ahead of them ends
   *  first (`waited` says something was), and no other continue of one starts until `run` is done. */
  private async holdingNudge<T>(ids: readonly string[], run: (waited: boolean) => Promise<T>): Promise<T> {
    const ahead = ids.flatMap((id) => this.nudging.get(id) ?? [])
    let release = (): void => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    for (const id of ids) this.nudging.set(id, held)
    try {
      await Promise.all(ahead)
      return await run(ahead.length > 0)
    } finally {
      for (const id of ids) if (this.nudging.get(id) === held) this.nudging.delete(id)
      release()
    }
  }

  private async continueErroredOnce(
    sessionId: string,
    restartedDescendants: boolean,
    reason: string,
    run: RunSettings | undefined,
    compactFirst: boolean,
    still: ((sessionId: string) => boolean) | undefined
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
    // The failure this continue is for: one that lands while the nudge goes out is a new stop, and keeps its card, its hold and its row.
    const failed = this.failureGen.get(sessionId) ?? 0
    await this.dropHandle(sessionId, { replacing: true })
    if (this.closed || (still && !still(sessionId))) return false
    const switched = run ? await this.applyRunSettings(sessionId, meta, run) : { handoff: '' }
    if (this.closed) return false
    const handoff = switched.handoff || this.lostNativeHandoff(this.store.getSession(sessionId) ?? meta)
    try {
      void this.armBaseline(sessionId)
      const handle = await this.handleFor(sessionId)
      // Stopped while the harness booted: it stays up, idle, and nothing is sent.
      if (still && !still(sessionId)) return false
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
        await handle.send(
          `${handoff ? `${handoff}\n\n` : ''}<continue-run>\nThe previous turn was cut off by ${reason}. ${restartedDescendants ? 'Your failed subagents were restarted first and are picking their work back up. ' : ''}Continue exactly where you left off: check your task list and your last few actions, finish anything half-done, and keep going. If the work was already complete, say so in one short line.\n</continue-run>${parked.text ? `\n\n${parked.text}` : ''}`
        )
      } catch (error) {
        this.parkReports(sessionId, parked.items)
        throw error
      }
      this.sentReports(sessionId, parked.items)
      // The replacement accepted the work. Only now settle the old chips;
      if (this.closed || (this.failureGen.get(sessionId) ?? 0) !== failed) return true
      // He stopped it while the nudge went out: the failure keeps showing, so its row stays his and what is parked keeps waiting.
      if (still && !still(sessionId)) return true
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
      // Stopped while the replacement booted: its rows are written already.
      if (error instanceof BootStopped) return false
      const current = this.store.getSession(sessionId)
      if (same && current && current.status !== 'paused') {
        this.append(sessionId, { type: 'status', status: 'error' })
      }
      throw error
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
    // A steer the harness being put down had not read, or one on its way to it, is the next harness's own message.
    this.steersSettled(sessionId)
    this.bumpSteerEra(sessionId)
    const handle = this.handles.get(sessionId)
    this.handles.delete(sessionId)
    this.starting.delete(sessionId)
    // The process takes its calls with it: nothing of them is left to move for a steer.
    this.callsInFlight.forget(sessionId)
    this.runsInFlight.forget(sessionId)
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
  private staleHandle(sessionId: string): boolean {
    if (!this.handles.has(sessionId)) return false
    if (this.pendingReboot.has(sessionId)) return true
    if (this.pinMoved.has(sessionId) && !this.watching.get(sessionId)?.length) return true
    const owed = this.handles.get(sessionId)?.needsReboot?.()
    if (owed) {
      console.log(`[sessions] ${sessionId}: a fresh harness for this turn (${owed})`)
      return true
    }
    const meta = this.store.getSession(sessionId)
    const spawned = this.spawnedWith.get(sessionId)
    if (!meta || !spawned) return false
    const routed = resolveModel(meta.provider, meta.model)
    const model = routed.provider === meta.provider ? routed.model : meta.model
    return (
      spawned.model !== (model ?? null) ||
      spawned.reasoning !== (meta.reasoning ?? null) ||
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

  /** At a turn start with no turn open: put a stale handle down so the next
   *  handleFor() resumes on the thread's settings. Its background tasks go
   *  with it; the status is left to the turn starting. */
  private async rebootIfStale(sessionId: string): Promise<void> {
    if (this.closed) return
    if (!this.staleHandle(sessionId)) return
    this.pendingReboot.delete(sessionId)
    this.pinMoved.delete(sessionId)
    await this.dropHandle(sessionId, { replacing: true })
  }

  /** A harness spawned into a missing cwd dies with the SDK's misleading
   *  "binary failed to launch (libc)" error. Catch it here instead — and
   *  for app-managed project worktrees, quietly remake the checkout: same
   *  slug → same path, and the branch is re-created from the repo HEAD
   *  when it was deleted along with the directory. */
  private async ensureCwd(meta: SessionMeta): Promise<void> {
    if (existsSync(meta.cwd)) return
    const project = meta.projectId ? this.store.getProject(meta.projectId) : null
    if (project && project.mode === 'worktree' && project.cwd === meta.cwd) {
      const ws = this.store.listWorkspaces().find((w) => w.id === project.workspaceId)
      if (ws) {
        const restored = await addProjectWorktree(ws.path, project.name, {
          branch: project.branch ?? undefined
        })
        if (restored.cwd === meta.cwd) return
        throw new Error(
          `this project's checkout was missing; its branch is now checked out at ${restored.cwd}, not ${meta.cwd} — repoint the project or remove that checkout`
        )
      }
    }
    throw new Error(`this thread's folder no longer exists: ${meta.cwd}`)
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

  private async handleFor(sessionId: string): Promise<DriverHandle> {
    if (this.closed) throw new BootStopped()
    const refused = this.turnRefusalOf?.(sessionId)
    if (refused) throw new Error(refused)
    // A harness spawned before the thread was narrowed never takes its turn, whatever the order of the marks and the send.
    if ((this.handles.has(sessionId) || this.starting.has(sessionId)) && this.narrowingMoved(sessionId)) {
      console.log(`[sessions] ${sessionId}: a fresh harness under the thread's narrowing`)
      await this.dropHandle(sessionId, { replacing: true })
    }
    const existing = this.handles.get(sessionId)
    if (existing) return existing
    const inflight = this.starting.get(sessionId)
    if (inflight) {
      // A start already under way may have read the thread before it was narrowed: judged once it lands.
      const handle = await inflight
      if (!this.narrowingMoved(sessionId)) return handle
      return this.handleFor(sessionId)
    }

    const stored = this.store.getSession(sessionId)
    if (!stored) throw new Error(`unknown session: ${sessionId}`)
    this.assertNotMoving(sessionId)
    // Every respawn (continue, account refresh, resume) reads the row, so a
    // row holding a display slug (`fable-5.1`) must be normalized here too,
    // not only at send time: the driver launches `--model` from this.
    const routed = resolveModel(stored.provider, stored.model)
    const meta = routed.provider === stored.provider ? { ...stored, model: routed.model } : stored
    // The last check before a process exists: a Work row on a harness with no fence boots nothing, however it came to be there.
    const unfenced = fencedSession(meta) ? workProviderRefusal(meta.provider) : null
    if (unfenced) throw new WorkRefused(unfenced)
    const driver = BUILT_IN_DRIVERS[meta.provider]
    // The account this process spends from: the pin that applies (its
    // project's, its workspace's), else the best account for its model by
    // the live load right now. Nothing is warm at spawn (no process), so
    // the sticky account is ignored, the same rule refreshAccount applies
    // to idle threads; a burst of resumes then spreads instead of stacking
    // on the last snapshot's favourite. The row shows the pick at once; the
    // gateway corrects it.
    const pin = this.pinOf(meta)
    const { route, current, vanished } = this.limits?.routeFor(meta, pin, { fresh: true }) ?? { route: null, current: null }
    if (vanished) this.accountGone(meta, pin, vanished)
    this.spawnedWith.set(sessionId, { model: meta.model ?? null, reasoning: meta.reasoning ?? null, pin: vanished?.pin ? null : (pin?.name ?? null), narrowed: this.narrowedKey(sessionId) })
    this.setAccount(sessionId, current)
    // A Meta model with no Meta key on this host never goes out unscoped to
    // Anthropic or OpenAI: the send fails here with the host's one line
    // (failureKind.ts reads it as account_unknown with Add key…).
    const noKey = this.limits !== null && route === null && routedProviderOf(meta.provider, meta.model) === 'meta'

    const startP = (noKey ? Promise.reject(new Error(NO_META_KEY_MESSAGE)) : this.ensureCwd(meta))
      .then(() => {
        if (this.closed) throw new BootStopped()
        // claude reads the away state into its system prompt at this spawn
        // (mechanicsFor), agy where its append carries the away mechanics
        // (systemPromptMechanics); every other harness reads it in its first
        // message, or not at all on a resume, so its next turn catches up.
        if (meta.provider === 'claude' || (meta.provider === 'antigravity' && systemPromptMechanics(meta)?.includes(AWAY_MECHANICS)))
          this.awayToldAs.set(sessionId, this.awayFor(sessionId))
        else this.awayToldAs.delete(sessionId)
        return driver.start({
          // Drivers seed goal state from here (resume dedup, watcher init).
          session: { ...meta, goal: this.goalOf(sessionId) },
          route,
          emit: (event) => {
            if (this.closed) return
            if (event.type === 'steer') this.stampSteer(sessionId, event.steerId, event.state, { how: event.how, reason: event.reason })
            else if (!this.interceptAway(sessionId, event)) this.append(sessionId, this.markedAnswer(sessionId, event))
          },
          requestApproval: (req) => this.requestApproval(sessionId, req),
          awaitBaseline: () => this.awaitBaseline(sessionId),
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
            for (const text of texts) {
              // A line bound to the turn it was sent into is thrown away with that turn, never held for the next message.
              const bound = this.boundLines.get(sessionId)
              if (bound?.text === text) {
                this.boundLines.delete(sessionId)
                bound.dropped()
                continue
              }
              this.holdNotice(sessionId, text)
            }
          },
          setNativeId: (nativeId) => {
            if (this.closed) return
            const next = this.store.updateSession(sessionId, { nativeId })
            if (next) this.notifyMeta(next)
          },
          nativeSessionLost: () => {
            if (this.closed) return
            const next = this.store.updateSession(sessionId, { nativeId: null })
            if (next) this.notifyMeta(next)
            void this.recoverLostNativeSession(sessionId)
          },
          harnessGone: () => {
            if (this.closed) return
            this.settleGoneHarness(sessionId)
          }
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
        // A fresh harness: its first context reading is its own fixed overhead.
        this.firstContexts.delete(sessionId)
        // A thread that went idle while its harness booted can now give its
        // slot to the queue (reclaimIdle only puts down a booted harness).
        if (this.indexOf().byId.get(sessionId)?.status === 'idle') this.scheduler.schedule()
        return handle
      })
      .catch((err) => {
        this.starting.delete(sessionId)
        this.stopBooting.delete(sessionId)
        if (this.closed || err instanceof BootStopped) throw err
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
    const masterWatch = event.type === 'status' && event.status === 'idle' && this.masterKeepsWatching(sessionId)
    if (masterWatch) event = { type: 'status', status: 'watching' }
    // Research boards: web tool calls anywhere in a research thread's agent
    // tree surface as research-source events on the ROOT session (partials
    // returned above, so every tool-call here is final).
    if (event.type === 'tool-call') this.harvestResearchCall(sessionId, event)
    else if (event.type === 'tool-result') this.harvestResearchTitle(sessionId, event)
    // A turn's phase before its first content is activity, never a row:
    // folded onto the meta and pushed, then dropped.
    if (event.type === 'phase') {
      if (event.phase === null) this.phases.delete(sessionId)
      else this.phases.set(sessionId, event)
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
      this.store.setSessionContext(sessionId, context)
      const meta = this.row(sessionId)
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
      const text = this.notes.textFor(sessionId)
      if (text) this.whisper(sessionId, notesAfterCompaction(text))
    }
    // What the running turn did, for the post-commit reminder: a shell
    // call that commits or merges, and whether update_notes ran.
    if (event.type === 'tool-call' || event.type === 'assistant-text') this.outputs.set(sessionId, (this.outputs.get(sessionId) ?? 0) + 1)
    if (event.type === 'tool-call') {
      if (isNotesCall(event.name)) this.turnNoted.add(sessionId)
      else if (isCommitCall(event.name, event.input)) this.turnCommitted.add(sessionId)
      // Any other work ends a notes streak (the call's duplicate rows are harmless here); a status post is a note too.
      if (!isNotesCall(event.name) && !isNoteDecisionCall(event.name) && !isPostStatusCall(event.name)) this.notesStreaks.delete(sessionId)
    }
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
      // A failure the host can resume by itself is a stop on its books, and the row says what it is owed (limitResume.ts).
      this.limitReasons.delete(sessionId)
      this.failureGen.set(sessionId, (this.failureGen.get(sessionId) ?? 0) + 1)
      const resume = this.resumer.stopped(sessionId, failure, { limitKnown: !!this.limits && !!owner && limitProviderOf(owner) !== null })
      event = { ...event, failure: resume ? { ...failure, resume } : failure }
    }
    // The settle that ends a stopped turn: what is parked for the thread
    // (its subagents' reports) waits for its next turn instead of starting one.
    const stoppedSettle = event.type === 'status' && event.status === 'idle' && this.stopping.has(sessionId)
    if (event.type === 'status' && event.status === 'starting') this.compactionTimes.delete(sessionId)
    if (event.type === 'status') {
      // The stop outlives a question's or an approval's `running` cleanup
      // and a `waiting`: the CLI's result still has to arrive.
      // A compaction that failed still lets the message behind it go (an error settle drains nothing else).
      if ((event.status === 'idle' || event.status === 'watching' || event.status === 'error' || event.status === 'stopped') && this.commandTurns.delete(sessionId) && event.status === 'error') {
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
        if (this.pinMoved.delete(sessionId) || owed) void this.dropHandle(sessionId)
      }
    }
    // The task fold is taken before the insert, so a warm-up it starts
    // reads only the rows before this one (todoFoldOf); null while one
    // reads, and this row waits for it.
    const warm = this.todoFoldOf(sessionId)
    const prev = this.folds.get(sessionId) ?? toFoldRow(sessionId, newFoldState())
    const row = this.store.appendEvent(sessionId, event)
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
      // A streamed delta changes no fold output, only the watermark: it
      // waits for the next non-delta event (a tool call, a status) or the
      // timer, so a token stream costs no fold writes.
      if (tasksMoved || goalMoved || recoveryMoved || failureMoved || !isDelta(event)) this.putFold(next)
      else this.deferFold(next)
    } else this.warming.get(sessionId)?.live.push(row)
    // A finished first turn upgrades the sliced-first-message title to a
    // generated one (fire-and-forget; the slice stays if the call fails).
    if (event.type === 'turn-complete') this.maybeRetitle(sessionId)
    if (event.type === 'turn-complete' || (event.type === 'status' && (event.status === 'idle' || event.status === 'error'))) this.steersSettled(sessionId)
    // The calls a steer may move aside; one the model starts with a steer still unread is timed from here.
    this.callsInFlight.observe(sessionId, event, row.ts)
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
      if (event.status !== 'watching') this.watchingSince.delete(sessionId)
      else if (cur?.status !== 'watching' || !this.watchingSince.has(sessionId)) this.watchingSince.set(sessionId, row.ts)
      // A turn starting takes the origin its send or resume left; a turn the
      // harness started itself (a wake, a report) is the app's.
      if ((event.status === 'starting' || event.status === 'running') && TURN_EDGE.has(cur?.status)) {
        this.bumpSteerEra(sessionId)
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
      else if (!(event.status === 'queued' && this.queuedResumes.has(sessionId))) {
        this.queuedResumes.delete(sessionId)
        this.store.clearResumeAfterBoot([sessionId])
      }
      // Live change stream (M22): watchers follow running sessions.
      if (next) liveDiffOnStatus(this, next, cur?.status)
      // A master that handed its work to a successor: the turn that asked has settled, so the mark is spent. It is
      // archived only when that turn ends idle with nothing after it (no queued message, parked report or pass) and
      // its batch is still closed; read before the settle below releases what waits.
      if ((event.status === 'idle' || event.status === 'watching' || event.status === 'error') && this.store.getSetting(HANDOVER_PREFIX + sessionId)) {
        this.store.setSetting(HANDOVER_PREFIX + sessionId, null)
        const quiet = !(this.queues.get(sessionId)?.length) && !(this.pendingReports.get(sessionId)?.length) && !this.passPending.has(sessionId)
        if (event.status === 'idle' && quiet && !batches()?.open(sessionId))
          void this.setArchived(sessionId, true).catch((err: unknown) => console.error(`[successor] archive of ${sessionId} failed:`, err))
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
        if (pass) {
          this.passPending.delete(sessionId)
          this.passActive.add(sessionId)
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
        } else if (stoppedSettle) {
          // The person's queued text still goes in (carrying the reports); nothing else wakes it.
          if ((this.queues.get(sessionId)?.length ?? 0) > 0) this.drainQueue(sessionId)
        } else {
          this.drainSettled(sessionId)
        }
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
        if (quietWatchSettle(next, event.status, this.writtenSince.get(sessionId)) && !prototypeLooksLines(next)) this.quietWatches.add(sessionId)
        else this.writtenSince.set(sessionId, false)
      } else if (next && cur?.status === 'watching' && event.status === 'idle' && this.quietWatches.has(sessionId) && settleTargets(next).length > 0) {
        // Its watch ended with no turn after a settle its listeners were not woken for: they hear the end now.
        this.quietWatches.delete(sessionId)
        settleToReport = next
        this.writtenSince.set(sessionId, false)
      }
      // A planning thread settling with a complete plan (plan_complete was
      // called this turn) runs the plan flow: the build starts when the
      // settings say so, and whoever started the plan hears of it. A batch
      // thread's master hears of it through that one report, not two.
      if (isPlanSettle(cur?.status, event.status, next)) {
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
      if (event.limit && !event.stopped) this.onLimitError(sessionId, event.limit.window)
      if (!event.stopped && event.failure?.roomElsewhere === false) this.holdForCap(sessionId, event.failure.account)
      if (event.message === FIRST_OUTPUT_SILENCE) this.recoverSilence(sessionId)
    }
    // A limited session settling lets its pending switch continue the tree;
    // one moving again by other means no longer waits on it.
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
    }
    if (event.type === 'turn-complete' && persisted?.status !== 'paused') {
      if (this.row(sessionId)?.projectId) scheduleMirror(this, sessionId)
      const asked = this.askTurns.delete(sessionId)
      if (!this.erroredTurns.has(sessionId)) {
        if (!asked) this.armTurnPass(sessionId)
        // A turn went through: the sign-in works again, so a later 401 posts afresh.
        this.signIns.delete(sessionId)
      }
    }
    // Every row moves the thread's clock: the meta's lastEventAt ("nothing for 3 h").
    this.lastActivity.set(sessionId, Math.max(this.lastActivity.get(sessionId) ?? 0, row.ts))
    for (const listener of this.subscribers.get(sessionId) ?? []) listener(row)
    for (const listener of this.eventListeners) listener(row)
    // A subagent stopped with its tree reports to no one: its parent was
    // stopped by the same Stop, and the report would wake it again.
    if (settleToReport && !this.quietSettles.delete(settleToReport.id)) notifyParentOfSettle(this, settleToReport, { hold: this.quietWatches.has(settleToReport.id) })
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
    if (isSearch) {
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

  /** A master posted an update of its own (a tool's post that moved its State line): what the notifier tells him. */
  onMasterPost(listener: (masterId: string, line: string) => void): () => void {
    this.masterPostListeners.add(listener)
    return () => this.masterPostListeners.delete(listener)
  }
  private masterPostListeners = new Set<(masterId: string, line: string) => void>()

  /** Every persisted row, any session: one listener for the whole registry. */
  onEvent(listener: SessionListener): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  onMeta(listener: MetaListener): () => void {
    this.metaListeners.add(listener)
    return () => this.metaListeners.delete(listener)
  }

  onRemoved(listener: RemovedListener): () => void {
    this.removedListeners.add(listener)
    return () => this.removedListeners.delete(listener)
  }

  // ── app lines to the harness (notes reminders, the post-compaction block) ──

  /** A line from the app to the harness outside any user message (a notes
   *  reminder, the notes block, a dev-server line, a master pin notice):
   *  into the live turn when the driver can put it where the model reads it
   *  before the turn ends (DriverHandle.whisper), else held ahead of the
   *  next real message. It never starts a turn of its own: a line sent as a
   *  message raced the turn's end, ran as a turn, and kept a thread looping
   *  on update_notes (docs/box.md "Thread notes"). */
  /** A host line into a live turn alone: whether the harness took it. Nothing is held for one it did not (masterRules.ts keeps what is owed). */
  whisperLive(sessionId: string, text: string): Promise<boolean> {
    const handle = this.handles.get(sessionId)
    if (!handle?.whisper || !isWorking(this.store.getSession(sessionId)?.status)) return Promise.resolve(false)
    this.lastActivity.set(sessionId, Date.now())
    return handle.whisper(text).catch(() => false)
  }

  /**
   * A host line for the thread's open turn and no other (the estimator's ask about a task's minutes, eta/restate.ts):
   * whether its harness took it. A harness may take a line and its turn end before the model reads it (Claude Code
   * hands a line over at the next tool result); such a line is thrown away as the turn ends, and `dropped` says
   * so, where any other line is held ahead of the next message. One a thread at a time: the newest.
   */
  whisperBound(sessionId: string, text: string, dropped: () => void): Promise<boolean> {
    const handle = this.handles.get(sessionId)
    if (!handle?.whisper || this.store.getSession(sessionId)?.status !== 'running') return Promise.resolve(false)
    this.boundLines.set(sessionId, { text, dropped })
    const refused = (): boolean => {
      if (this.boundLines.get(sessionId)?.text === text) this.boundLines.delete(sessionId)
      return false
    }
    return handle.whisper(text).then((taken) => taken || refused(), refused)
  }

  /** The line each thread's open turn was last given for that turn alone (`whisperBound`). */
  private readonly boundLines = new Map<string, { text: string; dropped: () => void }>()

  whisper(sessionId: string, text: string, stillTrue: () => boolean = () => true): void {
    const status = this.store.getSession(sessionId)?.status
    const handle = this.handles.get(sessionId)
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

  /** The master's own post is news of its batch, the one status that is: its row reads unread until he looks
   *  (docs/agents/read-and-unread.md "A master's batch"). A sub-master's is its master's to pass on. */
  private masterPosted(row: SessionMeta, line: string): void {
    if (!row.isMaster || row.parentId || row.archived || (row.masterId && row.masterId !== row.id)) return
    this.markUnread([row.id])
    for (const listener of this.masterPostListeners) listener(row.id, line)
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
      this.notes.write(sessionId, withStateLine(this.notes.read(sessionId).text || emptyNotes(), line), Date.now(), 'tool')
    } catch (err) {
      this.summarySpans.delete(sessionId)
      throw err
    }
    // No change of the State line wrote the row: it is written here.
    if (this.summarySpans.delete(sessionId)) {
      this.append(sessionId, { type: 'status-update', line: fitLine(line, STATUS_MAX_CHARS), summary: span })
      this.masterPosted(row, line)
    }
    return true
  }

  /** Has the thread finished a turn (batch.ts: an idle child is done only then)? */
  hasCompletedTurn(sessionId: string): boolean {
    return this.store.hasCompletedTurn(sessionId)
  }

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

  /** The batch closed with nothing coming (batch.ts review): a master left
   *  watching, with no report on its way, idles. */
  masterIdle(sessionId: string): void {
    if (this.closed) return
    if (this.store.getSession(sessionId)?.status !== 'watching') return
    if (this.reportsDue(sessionId) || this.draining.has(sessionId)) return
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
  private steerLive(sessionId: string, text: string, by: UserTextBy = APP_WROTE, ask = false): boolean {
    const status = this.store.getSession(sessionId)?.status
    if (status !== 'running' && status !== 'starting') return false
    const handle = this.handles.get(sessionId)
    if (!handle || this.isTreePaused(sessionId)) return false
    const steerId = randomUUID()
    if (turnByOf(by) === 'person') {
      this.turnBy.set(sessionId, 'person')
      this.readThrough.delete(sessionId)
      // An Ask is a question of his own: it settles none of the thread's (pointAtSteer).
      if (!ask) this.hisSteers.add(steerId)
    }
    if (!ask) this.askTurns.delete(sessionId)
    this.append(sessionId, { type: 'user-text', text, steerId, ...(ask ? { ask: true } : {}), by })
    this.steerWords.set(steerId, { sessionId, text, by })
    const again: QueuedSendOpts = { echoed: { first: false }, steerId, by, ...(ask ? { ask: true } : {}) }
    const turn = this.steerEra.get(sessionId)
    // A thread's own words into the turn (its master's, its parent's) say whose they are, as a send's do.
    const reader = this.row(sessionId)
    const from = reader ? this.wordFrom(reader, by) : null
    const deliver = async (): Promise<void> => {
      if (handle.alive?.() === false) throw new Error('harness gone')
      this.lastActivity.set(sessionId, Date.now())
      let inTurn = true
      await handle.send(from ? wrapThreadWord(text, from, true) : wrapSteer(text, ask), undefined, { steerId, notInTurn: () => (inTurn = false) })
      if (this.closed) return
      // In the turn it was sent into, and that turn still the open one: else it is some later turn's own message, read
      // at that turn's first output, and no question is its to settle.
      inTurn = inTurn && this.steerEra.get(sessionId) === turn && !this.isTreePaused(sessionId)
      this.stampSteer(sessionId, steerId, 'sent', { fallback: !handle.confirmsSteers || !inTurn })
      // The harness holds the steer: the call it waits behind moves aside (after the hand-over, so the
      // steer is there when the moved call's result sends the harness back to the model).
      const taken = this.steersTaken.get(handle) ?? new Set<string>()
      this.steersTaken.set(handle, taken.add(steerId))
      this.armSteerMove(sessionId)
      // A question that came while the message was on its way would hold it unread.
      if (inTurn && this.hisSteers.has(steerId)) this.pointOpenCards(sessionId, steerId)
    }
    void deliver()
      .catch(async (err: unknown) => {
        if (this.closed) return
        const message = err instanceof Error ? err.message : String(err)
        if (message.includes('harness gone')) {
          // The process behind the turn is gone: a fresh harness takes the
          // message as a turn of its own (resume keeps the conversation).
          await this.dropHandle(sessionId)
          await this.send(sessionId, text, again)
        } else {
          this.queueAdd(sessionId, text, again, true)
          this.stampSteer(sessionId, steerId, 'queued')
        }
      })
      .catch((err: unknown) => {
        if (this.closed) return
        this.stampSteer(sessionId, steerId, 'failed', { reason: err instanceof Error ? err.message : String(err) })
      })
    this.resolveSteerWaiters(sessionId, text, ask, from?.kind)
    return true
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
    opts: { how?: 'in-turn' | 'next-turn'; reason?: string; fallback?: boolean } = {}
  ): void {
    let byId = this.steers.get(sessionId)
    if (!byId) this.steers.set(sessionId, (byId = new Map()))
    const prev = byId.get(steerId)
    if (prev?.state === 'received') return
    if (prev?.state === state && state !== 'failed') return
    if (state === 'received' || state === 'failed') this.hisSteers.delete(steerId)
    byId.set(steerId, { state, fallback: opts.fallback ?? false })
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

  /** A turn settled: any steer it still holds at sent waits for the next turn's first output. */
  private steersSettled(sessionId: string): void {
    for (const [id, s] of this.steers.get(sessionId) ?? []) {
      if (s.state === 'sent' && !this.receiptSteers.has(id)) s.fallback = true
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

  /** The first-output watchdog settled the turn with nothing back: the
   *  message it carried goes to the front of the queue once, so the idle
   *  that follows sends it into a fresh harness; a second silence on the
   *  same message leaves the row errored (harness_crashed) instead. */
  private recoverSilence(sessionId: string): void {
    const last = this.store.lastUserRow(sessionId)
    if (!last || last.event.type !== 'user-text') return
    if (this.silenced.get(sessionId) === last.seq) {
      this.silenced.delete(sessionId)
      this.silenceFailed.add(sessionId)
      return
    }
    this.silenced.set(sessionId, last.seq)
    this.queueAdd(sessionId, last.event.text, { attachments: last.event.attachments, ask: last.event.ask, echoed: { first: last.first } }, true)
  }

  /** The gateway's word on a request of this thread: `since` when one went
   *  out, null when it ended (answered, failed, cut). An open request past
   *  PROVIDER_WAIT_MS reads "Waiting for the provider · 25 s" on the row
   *  while nothing finer is known (decorate); a ticker re-pushes such rows
   *  every 5 s so the seconds move. */
  providerRequest(sessionId: string, id: number, since: number | null): void {
    if (this.closed) return
    let open = this.providerOpen.get(sessionId)
    if (since !== null) {
      if (!open) this.providerOpen.set(sessionId, (open = new Map()))
      open.set(id, since)
    } else if (open) {
      open.delete(id)
      if (open.size === 0) this.providerOpen.delete(sessionId)
    }
    const meta = this.row(sessionId)
    if (meta && isWorking(meta.status)) this.notifyMeta(meta)
    if (this.providerOpen.size > 0 && !this.providerTicker) {
      this.providerTicker = setInterval(() => {
        const now = Date.now()
        for (const [id, requests] of this.providerOpen) {
          if (![...requests.values()].some((t) => now - t >= PROVIDER_WAIT_MS)) continue
          const row = this.row(id)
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
      const state = engine.get(session.id)
      if (state.blocked) {
        // A far child's id is `<env>:<session>`: its member row has the title.
        const id = state.blocked.sessionId
        const who = engine.members(session.id).find((m) => m.id === id)?.title ?? this.store.getSession(id)?.title
        return { line: blockedWords(state.blocked, who), detail: blockedDetail(state.blocked, who) }
      }
      const running = state.steps.find((s) => s.status === 'running')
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

  /** The provider-wait line for a running row: the oldest open request past the threshold, else null. */
  private providerWaitLine(sessionId: string, now = Date.now()): string | null {
    const open = this.providerOpen.get(sessionId)
    if (!open?.size) return null
    const oldest = Math.min(...open.values())
    const waited = now - oldest
    return waited >= PROVIDER_WAIT_MS ? providerWaitWords(Math.round(waited / 1000)) : null
  }

  /** The person spoke into the thread's turn: every wait_for_agent in
   *  flight there returns with the message (nextSteer). */
  private resolveSteerWaiters(sessionId: string, text: string, ask = false, from?: WordFrom['kind']): void {
    const waiters = this.steerWaiters.get(sessionId)
    if (!waiters) return
    this.steerWaiters.delete(sessionId)
    for (const w of waiters) w({ text, ask, ...(from ? { from } : {}) })
  }

  /** Whose word a thread's message to `meta` is (threadWord.ts): its batch's master's, or the thread's that
   *  started it (a subagent's parent; a thread on another host, which that host's `own` let through). Null for
   *  the person, the app, and a thread that is neither. */
  private wordFrom(meta: SessionMeta, by: UserTextBy | undefined): WordFrom | null {
    if (by?.kind !== 'thread') return null
    const title = this.row(by.sessionId)?.title
    if (!meta.parentId && meta.masterId === by.sessionId) return { kind: 'master', ...(title ? { title } : {}) }
    if (meta.parentId === by.sessionId || meta.startedBy === by.sessionId || by.environmentId) return { kind: 'starter', ...(title ? { title } : {}) }
    return null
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
    } else this.runOutput?.(sessionId, signal.callId, signal.output)
  }

  /** A piece of a running call's live output, for the host's keep; set by the host (runOutput.ts). */
  runOutput: ((sessionId: string, callId: string, text: string) => void) | null = null

  /** A thread left this host: nothing of what it ran is kept. */
  private forgetRuns(sessionId: string): void {
    this.runsInFlight.forget(sessionId)
    this.endedRuns.forget(sessionId)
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
    if (line === null ? !this.landings.delete(sessionId) : had?.line === line) return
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

  /** Work's word, at a turn's start, that the thread's tools changed since its last turn (index.ts sets it). */
  private toolNotice: ((sessionId: string) => string | null) | null = null
  setToolNotice(notice: ((sessionId: string) => string | null) | null): void {
    this.toolNotice = notice
  }

  /** What a master has not yet read of its batch, as one block ahead of its next wake (batchTimeline.ts news; index.ts sets it). */
  private batchNews: ((sessionId: string) => string) | null = null
  setBatchNews(news: ((sessionId: string) => string) | null): void {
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

  /** The held lines, once; '' when none. */
  private takeNotices(sessionId: string): string {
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
    // A master reads what its threads said and did since its last wake, once (batchTimeline.ts news).
    let news: string | null = null
    try {
      news = this.batchNews?.(sessionId) || null
    } catch {
      news = null
    }
    const list = this.notices.get(sessionId)
    if (!list?.length) return [away, tools, rules, news].filter(Boolean).join('\n\n')
    this.notices.delete(sessionId)
    return [away, tools, rules, news, ...list].filter(Boolean).join('\n\n')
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
    const decider = this.askDecider(sessionId)
    // Away answers every request. Full access answers approvals alone, and only those Away allows: a card Away denies
    // still asks him. A question is answered for him only by Away, or by his own rule that the thread asks nothing.
    const unasked = event.type !== 'question-request' ? null : decider === 'away' ? AWAY_QUESTION_REPLY : this.asksNothing(sessionId) ? UNASKED_QUESTION_REPLY : null
    const taken = event.type === 'question-request' ? unasked !== null : decider === 'away' || (decider === 'full' && this.awayAllows(sessionId, event.toolName))
    if (!taken) {
      if (deciding?.size) this.askingThrough.add(sessionId)
      return false
    }
    const marks = this.deciding.get(sessionId) ?? new Set<string>()
    marks.add(event.requestId)
    this.deciding.set(sessionId, marks)
    if (event.type === 'question-request') {
      const taken = takenFor(event.questions, unasked ?? AWAY_QUESTION_REPLY)
      // The rows say what was decided only once the driver has the answers: a card that opens after all was never decided.
      this.decideAway(sessionId, event, (handle) => {
        if (!handle.answer?.(event.requestId, taken.replies)) return false
        for (const line of taken.lines) this.awayNotice(sessionId, 'question', line)
        return true
      })
    } else if (decider === 'full') {
      this.decideAway(sessionId, event, (handle) => handle.approve?.(event.requestId, true) ?? false)
    } else {
      const allow = this.awayAllows(sessionId, event.toolName)
      this.awayNotice(sessionId, allow ? 'allowed' : 'approval', approvalLine(event.toolName, event.input, event.title))
      this.decideAway(sessionId, event, (handle) => handle.approve?.(event.requestId, allow, allow ? undefined : AWAY_APPROVAL_REPLY) ?? false)
    }
    return true
  }

  /**
   * Whether Away answers a tool's card with Allow, by the scope of the
   * thread that raised it (@shared/away awayVerdict). A code thread's card
   * is allowed, as it always was. A Work thread's is too, but for the cards
   * that change which servers it can reach (`addon_add`, `addon_remove`):
   * those wait for the owner, so an away agent cannot add a server of its
   * own choosing. A held act is no card and never comes here: Away does not
   * release one.
   */
  private awayAllows(sessionId: string, toolName: string): boolean {
    return awayVerdict({ what: 'tool', tool: toolName }, this.get(sessionId)?.scope) === 'allow'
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
    this.decideAway(sessionId, event, (handle) => {
      if (!handle.answer?.(event.requestId, answers)) return false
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
    decide: (handle: DriverHandle) => boolean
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
      const handle = this.handles.get(sessionId)
      if (!handle || !decide(handle)) return false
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
    this.away?.count(sessionId)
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

  /** The flip to away for a kind: every card already waiting on a thread of
   *  that kind is answered the same way (a question with its recommended
   *  option; an approval allowed, unless it is a money act raised with
   *  awayDenies). Their rows were written, so they resolve where they
   *  stand. A `run-skip` card allowed is Run now. A thread of the other
   *  kind keeps its card. */
  private answerWaitingCards(kinds: readonly AwayKind[]): void {
    const waiting = [...this.indexOf().byId.values()].filter((s) => s.status === 'waiting' && !s.archived).map((s) => s.id)
    for (const sessionId of waiting) {
      if (!kinds.includes(this.awayKind(sessionId)) || !this.awayFor(sessionId)) continue
      // A question kept open across a restart has no harness: its answer starts a turn (answer). An approval's call died with the process.
      // Questions by the thread's own wait (openQuestions), so an old card a dead process left open is never answered here.
      for (const req of this.openQuestions(sessionId)) {
        const taken = takenFor(req.questions, AWAY_QUESTION_REPLY)
        // The rows say what was decided only once the card is settled: one that could not be keeps asking, with no row.
        const noted = (): void => {
          for (const line of taken.lines) this.awayNotice(sessionId, 'question', line)
        }
        if (this.handles.get(sessionId)?.answer?.(req.requestId, taken.replies)) noted()
        else void this.answer(sessionId, req.requestId, taken.replies).then((settled) => { if (settled && !this.closed) noted() }, () => {})
      }
      if (!this.handles.has(sessionId)) continue
      for (const req of this.store.unresolvedRequests(sessionId, AWAY_SWEEP_ROWS)) {
        if (req.type === 'question-request') {
          continue
        } else {
          const allow = !this.pendingAwayDenies.has(`${sessionId}\0${req.requestId}`) && this.awayAllows(sessionId, req.toolName)
          this.awayNotice(sessionId, allow ? 'allowed' : 'approval', approvalLine(req.toolName, req.input, req.title))
          void this.approve(sessionId, req.requestId, allow, allow ? undefined : AWAY_APPROVAL_REPLY)
        }
      }
    }
  }

  /** After a boot: a question kept open across the restart, on a thread whose kind is already away, is answered as the
   *  flip would have answered it (the host died between his flip and the answer, or the flip came while it was down). */
  answerAwayWaiting(): void {
    if (this.closed) return
    this.answerWaitingCards(AWAY_KINDS)
  }

  /** A thread's kind for Away, from its row's scope; a thread this host does not hold has none. */
  private awayKind(sessionId: string): AwayKind {
    return awayKindOfSession(this.get(sessionId))
  }

  /** Who answers this thread's approvals in his place: Away for its kind, else Full access, else nobody (@shared/away askDeciderOf). */
  private askDecider(sessionId: string): AskDecider {
    return askDeciderOf(this.awayFor(sessionId), this.get(sessionId)?.permission)
  }

  /**
   * Is the person away for THIS thread: its own kind's switch (Code, or Work
   * for a thread stamped `scope: 'work'`). An id this host holds no row for
   * reads away only when both kinds are: the reading that never answers for
   * him where one kind still asks.
   */
  awayFor(sessionId: string): boolean {
    const away = this.away
    if (!away) return false
    const meta = this.get(sessionId)
    return meta ? away.on(awayKindOfSession(meta)) : away.on('code') && away.on('work')
  }

  private awayCatchUp(sessionId: string): string {
    const now = this.awayFor(sessionId)
    if ((this.awayToldAs.get(sessionId) ?? false) === now) return ''
    this.awayToldAs.set(sessionId, now)
    return awayBlock(now, this.isMaster(sessionId))
  }

  /** Away flipped for these kinds (away.ts): every running turn of a kind
   *  that changed hears its own kind's state now; every other thread of it
   *  at its next turn (takeNotices) or its next spawn (mechanicsFor). A
   *  thread of a kind that did not change hears nothing. Turning a kind on
   *  also answers that kind's cards already waiting. */
  awayChanged(changed: readonly AwayKind[]): void {
    for (const sessionId of [...this.notedDecisions.keys()]) {
      if (changed.includes(this.awayKind(sessionId))) this.notedDecisions.delete(sessionId)
    }
    this.answerWaitingCards(changed)
    for (const [sessionId, handle] of this.handles) {
      if (!changed.includes(this.awayKind(sessionId))) continue
      const status = this.store.getSession(sessionId)?.status
      if (status !== 'running' && status !== 'starting' && status !== 'waiting') continue
      const enabled = this.awayFor(sessionId)
      if ((this.awayToldAs.get(sessionId) ?? false) === enabled) continue
      this.awayToldAs.set(sessionId, enabled)
      this.lastActivity.set(sessionId, Date.now())
      // Not taken: the next turn catches up.
      handle.send(awayBlock(enabled, this.isMaster(sessionId))).catch(() => this.awayToldAs.delete(sessionId))
    }
    this.awayMasters(changed)
  }

  /** A master with an open batch, of a kind that flipped: on, one watching
   *  now wakes with the night order (takeNotices' catch-up) instead of
   *  reading it at its next report, so it plans the night while he is still
   *  there to see it; off, each holds STATUS_BACK_LINE for its next wake (a
   *  running one hears it now), so the first status he reads is current. */
  private awayMasters(changed: readonly AwayKind[]): void {
    for (const masterId of batches()?.openMasters() ?? []) {
      if (!changed.includes(this.awayKind(masterId))) continue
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
   *  what they should say. Below half the window counts as a fresh window. */
  private checkNotesReminder(sessionId: string, tokens: number, window: number | null): void {
    if (!window || window <= 0) return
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
    this.whisper(sessionId, NOTES_REMINDER_CONTEXT)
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
    try {
      await this.rebootIfStale(sessionId)
      const handle = await this.handleFor(sessionId)
      if (this.closed) return
      this.append(sessionId, { type: 'turn-pass', actions: ['Notes'] })
      this.lastActivity.set(sessionId, Date.now())
      await handle.send(NOTES_REMINDER_COMMIT)
    } catch {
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
    for (const l of this.queueListeners) l(sessionId, items)
  }

  /** A message composed mid-turn. With `opts.steer` (the composer's Steer),
   *  and for a master always (CLAUDE.md "Master threads"), it goes straight
   *  into the live turn: the transcript keeps the user row, the harness
   *  reads it now, and a wait_for_agent in flight returns on it (nextSteer).
   *  Attachments and a front-queued retry always queue. The answer says
   *  which happened, so a caller never looks for its text in the list. */
  queueAdd(sessionId: string, text: string, opts?: QueuedSendOpts, front = false): QueueAddResult {
    this.assertNotMoving(sessionId)
    if (turnByOf(opts?.by) !== 'app') this.writtenSince.set(sessionId, true)
    const { steer, ask: marked, ...kept } = opts ?? {}
    const rest: QueuedSendOpts = asksQuestion(text, marked) ? { ...kept, ask: true } : kept
    const item: QueuedMessage = { id: nanoid(10), text, ts: Date.now(), ...rest }
    // Queue or Steer, his message into a thread that waits on a question answers the card (answerByMessage). With
    // files it goes into the turn the card held, as Send now does; with no harness behind the card it is the next
    // turn, ahead of what was queued before it.
    const behindCommand = this.commandTurns.has(sessionId) || (this.queues.get(sessionId)?.some((m) => isCompactCommand(m.text)) ?? false)
    // A /compact, or a message waiting behind one (Compact, then send), never answers a card.
    const card = front || rest.echoed || isCompactCommand(text) || behindCommand ? null : this.answerByMessage(sessionId, text, { by: rest.by, files: !!rest.attachments?.length, ask: rest.ask, provider: rest.provider, model: rest.model })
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
    const steerable = !front && !rest.attachments?.length && !isCompactCommand(text) && !queuedCommand && !this.awaitingReceipt.has(sessionId)
    if (steerable && (steer || this.isMaster(sessionId)) && this.steerLive(sessionId, text, rest.by, rest.ask)) {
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
    const settled = status === 'idle' || status === 'watching' || (afterFailure && (isCompactCommand(text) || this.compactionFailed.delete(sessionId)))
    if (settled && !this.isTreePaused(sessionId)) {
      this.drainQueue(sessionId)
    }
    return { kind: 'queued', item }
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
  async queueSteer(sessionId: string, messageId: string): Promise<void> {
    if (this.isTreePaused(sessionId)) return
    const q = this.queues.get(sessionId) ?? []
    const item = q.find((m) => m.id === messageId)
    if (!item) return
    const status = this.store.getSession(sessionId)?.status
    // A queued /compact runs when the turn ends; as a steer it would compact nothing.
    if ((status === 'running' || status === 'starting' || status === 'waiting') && isCompactCommand(item.text)) return
    // Nothing goes into a compaction the queue released, nor past one still waiting: it is the turn after.
    // Nor ahead of the steers a Stop is about to send again.
    if (this.commandTurns.has(sessionId) || this.awaitingReceipt.has(sessionId)) return
    if (q.slice(0, q.indexOf(item)).some((m) => isCompactCommand(m.text))) return
    this.queues.set(
      sessionId,
      q.filter((m) => m.id !== messageId)
    )
    this.notifyQueue(sessionId)
    // Into a live turn it is a steer: the user row carries an id and the
    // harness reads the text wrapped like the composer's steer. A turn
    // waiting on a card of the person's is live too: the harness holds the
    // text until they answer, and the bubble says so (steerWait.ts).
    const live = (status === 'running' || status === 'starting' || status === 'waiting') && this.handles.has(sessionId)
    const steerId = item.steerId ?? (live ? randomUUID() : undefined)
    const opts = { ...item, ...(steerId ? { steerId } : {}), ...(live ? { steer: true } : {}) }
    try {
      await this.send(sessionId, item.text, opts)
    } catch {
      this.queueAdd(sessionId, item.text, { ...item, ...(steerId ? { steerId } : {}) }, true)
      if (steerId) this.stampSteer(sessionId, steerId, 'queued')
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
    // Reports whose text rides in the notices this pass takes.
    let carried: AgentReport[] = []
    try {
      await this.rebootIfStale(sessionId)
      const handle = await this.handleFor(sessionId)
      if (this.closed) return
      this.notesStreaks.delete(sessionId)
      this.append(sessionId, { type: 'turn-pass', actions: passActions(pass) })
      this.lastActivity.set(sessionId, Date.now())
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
        const where = project?.branch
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
      // A settle with an unfinished list is housekeeping, not a finish
      // line — the pass must not read as "the work is done".
      const tally = this.tasksOf(sessionId)
      const unfinished =
        tally && tally.done < tally.total
          ? `\nThe task list shows only ${tally.done}/${tally.total} tasks completed — this pass only tidies what exists. End by saying plainly that the work is UNFINISHED and what remains, so the user can resume it.`
          : ''
      void this.armBaseline(sessionId)
      const notices = this.takeNotices(sessionId)
      carried = this.takeCarried(sessionId)
      await handle.send(
        `${notices ? `${notices}\n\n` : ''}<turn-pass>\nThe turn settled. The completed-turn setting now asks you to:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nThese are the project's own completion settings — they OVERRIDE any branch, worktree, PR, or completion convention a skill or other instruction gave earlier in this thread. If the turn changed nothing to verify, build, or commit, say so in one short line and stop. Never start new feature work in this pass.${unfinished}\n</turn-pass>`
      )
      this.sentReports(sessionId, carried)
    } catch {
      // Harness refused (gone, mid-restart) — settle back to normal flow.
      this.parkReports(sessionId, carried)
      this.passActive.delete(sessionId)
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
   *  (a landing's promise, mergeReview.ts) lets that record go only on true. */
  deliverAgentReport(sessionId: string, report: AgentReport, opts: { hold?: boolean } = {}): boolean {
    if (this.closed) return false
    // A report is a model's next input: a guest link's address in it (a child's reply, a far host's) reads as its chip.
    report = { ...report, text: maskGuestAddresses(report.text), ...(opts.hold ? { held: true } : {}) }
    // One settle an agent: a newer one takes the place of the one still parked, whose reply it repeats or outdates.
    const list = (this.pendingReports.get(sessionId) ?? []).filter((r) => !(report.settle && r.settle && r.agentId === report.agentId))
    list.push(report)
    this.pendingReports.set(sessionId, list)
    this.saveParked(sessionId)
    // A held report starts no turn: it is read with whatever wakes the thread next.
    if (report.held) return true
    const status = this.store.getSession(sessionId)?.status
    if ((status === 'idle' || status === 'watching') && !this.isTreePaused(sessionId)) {
      this.drainSettled(sessionId)
    }
    return true
  }

  /** Whether a report waits that is owed a turn of its own (a held one rides another's). */
  private reportsDue(sessionId: string): boolean {
    return this.pendingReports.get(sessionId)?.some((r) => !r.held) ?? false
  }

  /** The thread has read this agent's settle in a tool's answer (wait_for_agent, check_agent: orchestration.ts
   *  `collected`): the report of it still parked for the thread's next turn is dropped, so the turn's end does not
   *  wake it with a reply it has. A report a send has already claimed goes out with that send. */
  dropSettleReports(sessionId: string, agentId: string): void {
    const list = this.pendingReports.get(sessionId)
    if (this.closed || !list?.some((r) => r.settle && r.agentId === agentId)) return
    const rest = list.filter((r) => !(r.settle && r.agentId === agentId))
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
  private drainSettled(sessionId: string): void {
    if (this.closed) return
    if (this.awaitingReceipt.has(sessionId)) return
    if ((this.queues.get(sessionId)?.length ?? 0) > 0) this.drainQueue(sessionId)
    else this.drainReports(sessionId)
  }

  /** The parked reports, off the list and onto the transcript as their
   *  rows; their texts joined, '' when none. The caller sends them. */
  private takeReports(sessionId: string): { items: AgentReport[]; text: string } {
    const list = this.pendingReports.get(sessionId)
    if (!list?.length) return { items: [], text: '' }
    const items = list.splice(0)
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

  /** Reports the harness refused (gone, mid-restart) go back to the front of the list for the next settle. */
  private parkReports(sessionId: string, items: AgentReport[]): void {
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

  /** On settle with nothing of the person's waiting: send every parked
   *  report to the harness in ONE turn (one agent-report row each), the
   *  held notices ahead of them — several children settling behind a busy
   *  parent used to cost a wake turn apiece. Returns whether reports took
   *  this settle. */
  private drainReports(sessionId: string, opts: { wake?: boolean; /** A line of this send's own, after the held lines and the reports: never held, parked or said later (wakeSettled). */ line?: string } = {}): boolean {
    if (this.closed) return false
    if (this.isTreePaused(sessionId)) return false
    if (this.capHolds.has(sessionId)) return false
    if (this.draining.has(sessionId)) return false
    if (!this.reportsDue(sessionId) && !opts.wake && !opts.line) return false
    // A thread the host is about to resume takes them in that one send; one whose night is spent, in the person's own message.
    if (this.resumer.holds(sessionId)) return false
    this.draining.add(sessionId)
    this.stopWatching.delete(sessionId)
    let taken: AgentReport[] = []
    void (async () => {
      await this.rebootIfStale(sessionId)
      let handle = await this.handleFor(sessionId)
      if (this.closed) return
      const { items, text } = this.takeReports(sessionId)
      taken = items
      this.notesStreaks.delete(sessionId)
      this.lastActivity.set(sessionId, Date.now())
      void this.armBaseline(sessionId)
      const notices = this.takeNotices(sessionId)
      // The notices may hold the text of reports claimed for a message of his: this send carries those too.
      taken = [...items, ...this.takeCarried(sessionId)]
      // A wake for Away with nothing held (a harness just spawned with the block in its prompt) still says it.
      const body = [notices, text, opts.line].filter(Boolean).join('\n\n') || (opts.wake ? awayBlock(true, this.isMaster(sessionId)) : '')
      try {
        await handle.send(body)
      } catch (err) {
        if (this.closed) return
        // The handle's harness is gone (a dead watching master): a fresh one
        // takes the reports, as send() does for a person's message.
        if (!(err instanceof Error && err.message.includes('harness gone'))) throw err
        await this.dropHandle(sessionId)
        handle = await this.handleFor(sessionId)
        await handle.send(body)
      }
      this.sentReports(sessionId, taken)
    })()
      .catch(() => {
        this.parkReports(sessionId, taken)
        // Not woken: its next turn catches up.
        if (opts.wake) this.awayToldAs.delete(sessionId)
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
    if (this.awaitingReceipt.has(sessionId)) return
    if (this.isTreePaused(sessionId)) return
    if (this.draining.has(sessionId)) return
    const q = this.queues.get(sessionId)
    if (!q?.length) return
    const item = q.shift()!
    this.notifyQueue(sessionId)
    this.draining.add(sessionId)
    const command = isCompactCommand(item.text)
    if (command) this.commandTurns.add(sessionId)
    // A /compact goes alone: the parked reports stay parked for the message after it.
    const reports = command ? { items: [], text: '' } : this.takeReports(sessionId)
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
    void this.send(sessionId, item.text, newPass ? { ...item, newPass: true } : item)
      .catch((err: unknown) => {
        if (this.closed) return
        this.parkReports(sessionId, reports.items)
        // A compaction the harness refused is said, never retried: the message behind it goes next.
        if (command) {
          this.commandTurns.delete(sessionId)
          this.append(sessionId, { type: 'error', message: `compaction did not start: ${err instanceof Error ? err.message : String(err)}` })
          // The row is settled, so the message behind it, queued now or later, goes.
          if (isWorking(this.row(sessionId)?.status)) this.append(sessionId, { type: 'status', status: 'idle' })
          setTimeout(() => this.drainQueue(sessionId), 0)
          return
        }
        q.unshift(item)
        this.notifyQueue(sessionId)
      })
      .finally(() => this.draining.delete(sessionId))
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
    const live = session.status === 'running' || session.status === 'starting'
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
        batch = { out: out.length, total: kids.length }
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
      treeHasLiveWork: tree.hasLiveWork,
      treeHasPaused: tree.hasPaused,
      treeFrozenActiveElapsed: tree.frozenActiveElapsed
    }
    if (session.scope !== 'work') return decorated
    // A Work subagent's record, as ids and kinds (work/working.ts); absent when it keeps none.
    if (session.parentId) {
      const working = this.workingOf?.(session) ?? null
      return working ? { ...decorated, working } : decorated
    }
    // A Work root's outcome line, read from what it is decorated with (work/threads/record.ts); a code thread's meta is as it was.
    return this.workOutcomeOf ? { ...decorated, workOutcome: this.workOutcomeOf(decorated) } : decorated
  }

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
      for (const l of this.metaListeners) l(decorated, 'work')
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
    if (live && awaiting?.size) {
      const line = waitingOnLine([...awaiting.keys()], titleOf)
      const said = held ? thenYourMessage(line) : line
      const since = this.awaitSince.get(session.id)?.since
      return { activity: said, statusDetail: said, busyWith: { line: said, ...(since ? { since } : {}) } }
    }
    // A command the open turn has waited on past its floor: the line it already has, and when the command began;
    // one that never started says so in place of what it would run.
    const run = live ? headItem((background?.tasks ?? []).filter((t) => t.foreground).map((t) => ({ ...t, quietSince: t.life?.quietSince, notStarted: t.life?.notStarted }))) : null
    if (run) {
      const life = background?.tasks.find((t) => t.id === run.id)?.life
      const { lead, about } = runPhrase(run.label)
      const line = life?.notStarted ? `Not started ${cutAtWord(run.label, BUSY_LINE_MAX - 12)}` : `${lead} ${cutAtWord(about, BUSY_LINE_MAX - lead.length - 1)}`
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
    for (const l of this.metaListeners) l(decorated, producer)
    if (session.parentId) {
      const root = index.byId.get(this.rootSessionOf(session.id))
      if (root) {
        const decoratedRoot = this.decorate(root, index)
        for (const l of this.metaListeners) l(decoratedRoot, producer)
      }
      // A parent below the root waiting on this child says it by title: a new title re-words it.
      const parent = root?.id === session.parentId ? null : index.byId.get(session.parentId)
      if (parent && this.awaiting.get(parent.id)?.has(session.id)) {
        const decoratedParent = this.decorate(parent, index)
        for (const l of this.metaListeners) l(decoratedParent, producer)
      }
    }
  }

  /** Stop the registry before its store closes; late callbacks do nothing. */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.pendingTitles.clear()
    this.resumer.close()
    if (this.limitStamps) clearInterval(this.limitStamps)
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
    await Promise.allSettled([...this.handles.values()].map((h) => h.dispose()))
    this.handles.clear()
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
