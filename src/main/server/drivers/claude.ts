import { OWNER_MARK } from '@shared/bashMarks'
import { randomUUID } from 'node:crypto'
import { writtenPath } from '../checkpointTurns'
import { sisterClaudeOptions, sisterHooks } from '../sister/harness'
import type { ChildProcess } from 'node:child_process'
import { harnessEnvFor, isFenced, isTrial, TRIAL_DENIED_BUILTINS, TRIAL_NETWORK_TOOLS, trialNetwork, trialToolRefusal } from '../modelTests/fence'
import { trialLaunch, trialShellPrefix } from '../modelTests/wall'
import { trialClaudeConfig } from '../modelTests/claudeHome'
import type {
  CanUseTool,
  HookInput,
  HookJSONOutput,
  Options,
  PermissionMode,
  SDKMessage,
  SDKUserMessage,
  SpawnedProcess,
  query
} from '@anthropic-ai/claude-agent-sdk'
import { readFileSync, realpathSync } from 'node:fs'
import { access, open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { nativeImage } from 'electron'
import type { AgentEvent, Attachment, BackgroundTask, BackgroundTaskKind, PermissionPolicy } from '@shared/events'
import { BACKGROUND_CHECK_WORDS } from '@shared/statusWords'
import { runLabel } from '@shared/runWords'
import { detached } from '../runItems'
import { claudeShellEnv, jobStartedHook } from '../shellEnv'
import { HELD, LANDS, noteChange, testRunNote, unreadNote, type TestNotes } from '../testRunNote'
import { STEER_MOVED_NOTE } from '../notesPrompts'
import { QUESTION_HOOK_TIMEOUT_S } from '@shared/questions'
import { updatersOffEnv } from '@shared/agentApps'
import { limitField } from '../limitText'
import { currentLag } from '../stalls'
import type { DriverCtx, DriverHandle, HarnessDriver, SendOpts } from './types'
import { SendStoodDown } from './types'
import { FIRST_OUTPUT_SILENCE } from './silence'
import { longSleepHook } from './longSleep'
import { parsePartialJson } from './partial-json'
import { toolDisplay } from './display'
import {
  chatSpawnPrompt,
  implementerSpawnPrompt,
  planningSpawnPrompt,
  projectPlanSpawnPrompt,
  researchSpawnPrompt,
  prototypeSpawnPrompt,
  ORCHESTRATOR_TOOLS,
  orchestratorMcp,
  orchestratorPrompt,
  researchWriteRoots,
  rulesFor
} from '../orchestration'
import { APP_TOOLS, appToolsMcp, computerMechanicsFor, releaseAppTools, withWorkTools } from '../apptools'
import { loadClaudeSdk } from '../claudeSdk'
import { masterEditRefusal } from '../batch'
import { configEditRefusal } from '../plainFolder'
import { macToolsHooks, withMacTools } from '../macTools'
import { computerHooks } from '../computer/mcp'
import { confirmFarDesktop, mayUseFarDesktop } from '../work/scope'
import { fencedSession, projectThread } from '@shared/work/ids'
import { oneKindInstructionsOf, oneKindOf, plainJobNameOf } from '../work/oneKind'
import { plainJobStandingRule, WORK_STANDING_RULE } from '../work/preamble'
import { claudeNotesOf, withThreadNotes } from './threadNotes'
import { harnessDeniedOf, narrowedToolRefusal } from '../work/narrowing'
import { isReviewSeat } from '../reviews/seats'
import { expandSlashRefs } from '../slash'
import { claudeExecutable, resolveClaude, threadCaps, withoutHostKeys } from './binaries'
import { clampReasoning, isMetaModel, isModeRung, type ProviderId, type Reasoning } from '@shared/catalog'
import { claudeCompactCeiling, claudeCompactWindow, claudeWindow, clampCompactWindow, type ThreadOrigin } from '@shared/compaction'
import { routedEndpointFor } from '../endpoint'
import { gateway } from '../gateway'
import { spawnOrAdoptClaude } from './claudeWarm'
import { ROUTED_OAUTH, claudeSkillRootFor, claudeSkillsGeneration } from '../skills/claudeRoots'
import { countRefusals, takeRefused } from '../refusedSignIns'
import { userServersHeldBack } from '../userServers'
import { noteOwnServers, openServersFor, ownHoldAtStart, ownRulesAtStart, ownSendHeld, ownServerDown, ownServerGone, ownServerRefusal, startedWithRepoHooks } from '../openServers'
import { claudeFastFor, noteClaudeInit } from './claudeTiers'
import { findPrelude } from '../findIndex'
import { guardInstanceEnv, unwrapBashCommand, wrapBashCommand } from '../processGuard'

/** The editing tools: an orchestrator without self-edit loses them, and a master is refused them while a batch thread is live. */
const EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']
// Test override of the CLI's autoCompactWindow, clamped to what it accepts
// (100k arms compaction at ~67k; CLAUDE_AUTOCOMPACT_PCT_OVERRIDE in the
// harness env goes lower).
const AUTO_COMPACT_WINDOW_OVERRIDE = Number(process.env.TEMP_CODE_AUTO_COMPACT_WINDOW) || null

/**
 * Claude driver — the Claude Code harness as a library. The SDK spawns the
 * official CLI over pipes and runs under the user's own `claude` login
 * (Agent SDK subscription credit). We never touch credentials.
 *
 * Uses streaming-input mode: one long-lived query() per session, send()
 * pushes user messages into its input iterable.
 *
 * Mapping verified against the live stream (scripts/sdk-dump.ts):
 *  - deltas carry (msgId, blockIndex) from message_start/content_block_*
 *    so folding replaces the right block across multi-message turns
 *  - tool calls surface early at content_block_start, replaced with full
 *    input by the final assistant message (same callId)
 *  - parent_tool_use_id (in-harness Task subagents) rides along as
 *    parentCallId; the UI nests that output under the Task chip
 *  - result.total_cost_usd/usage are cumulative for the whole session —
 *    the UI shows the latest, never sums
 */

/** Longest image side the API accepts without rejection (2000px limit). */
const MAX_IMAGE_EDGE = 1568

/** Unbounded async queue bridging send() calls into query()'s input iterable. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private buffer: SDKUserMessage[] = []
  private waiters: ((v: IteratorResult<SDKUserMessage>) => void)[] = []
  private closed = false

  /** `uuid` (a steer's id) rides as the message's client uuid; the CLI
   *  names it in `user_message_uuids` once the model has it (readSteers). */
  push(text: string, attachments: Attachment[] = [], uuid?: string): void {
    // Images become native content blocks; other files ride along as path
    // references the harness reads itself.
    type Content = SDKUserMessage['message']['content']
    const content: Exclude<Content, string> = []
    const refs: string[] = []
    for (const a of attachments) {
      if (a.kind === 'image' && a.mime) {
        try {
          // Oversized images (>2000px on a side) get rejected by the API and
          // have wedged the CLI at result time — downscale before sending.
          let data: string
          let mediaType = a.mime
          const img = nativeImage.createFromPath(a.path)
          const size = img.isEmpty() ? { width: 0, height: 0 } : img.getSize()
          if (size.width > MAX_IMAGE_EDGE || size.height > MAX_IMAGE_EDGE) {
            const s = MAX_IMAGE_EDGE / Math.max(size.width, size.height)
            data = img
              .resize({
                width: Math.round(size.width * s),
                height: Math.round(size.height * s)
              })
              .toJPEG(85)
              .toString('base64')
            mediaType = 'image/jpeg'
          } else {
            data = readFileSync(a.path).toString('base64')
          }
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: mediaType as 'image/png', data }
          })
        } catch {
          refs.push(a.path)
        }
      } else {
        refs.push(a.path)
      }
    }
    const full = refs.length
      ? `${text}\n\n${refs.map((p) => `Attached file: ${p}`).join('\n')}`
      : text
    content.push({ type: 'text', text: full })
    const msg: SDKUserMessage = {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      session_id: '',
      ...(uuid ? { uuid: uuid as SDKUserMessage['uuid'] } : {})
    }
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: msg, done: false })
    else this.buffer.push(msg)
  }

  close(): void {
    this.closed = true
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true })
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        const buffered = this.buffer.shift()
        if (buffered) return Promise.resolve({ value: buffered, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => this.waiters.push(resolve))
      }
    }
  }
}

/** Per-session mutable stream state (current message id per subagent lane). */
export interface StreamState {
  /** key: parent_tool_use_id ?? '' → current API message id in that lane */
  currentMsgId: Map<string, string>
  /** per lane, the running message's text and thinking blocks whose whole row has not come, in order */
  openProse: Map<string, { type: 'text' | 'thinking'; index: number }[]>
  /** key: `${lane}:${blockIndex}` → tool input JSON accumulating from deltas */
  toolInput: Map<string, { callId: string; name: string; json: string; lastEmit: number }>
  /** key: call id → the finished call's event as sent from the stream (JSON), until the whole message brings the
   *  call again or the turn's result comes: a copy equal in every field is not sent again */
  sentCalls: Map<string, string>
  /** a turn is in flight (send happened, no result yet) — lets the drain
   *  loop settle the status if the stream dies without one */
  working: boolean
  /** set when a top-lane assistant message finished with NO tool calls —
   *  the only thing left is the result, so prolonged silence after this
   *  means the CLI wedged (seen with oversized image attachments). Any
   *  other message disarms it; tool execution is never mistaken for a
   *  wedge because its assistant message carries tool_use blocks. */
  armedAt: number | null
  /** one stdin nudge per armed stretch */
  nudged: boolean
  /** the API refused the transcript ("Prompt is too long") — the drain
   *  loop compacts in place once the turn settles so the next send fits */
  overflowed: boolean
  /** last live context footprint forwarded (dedupes context events) */
  contextTokens: number
  /** one recovery compact per overflow; a compact that lands re-arms */
  compactRecoveryTried: boolean
  /** the host's recovery from an overflow: its /compact is running, or has
   *  landed and the refused turn goes again when that turn's result comes */
  recovery: 'compacting' | 'compacted' | null
  /** the last whole turn sent, for the one resend after an overflow */
  /** The turn the overflow recovery may send again; never a board order (`order`: the recovery surfaces its cut turn). */
  lastTurn: { text: string; attachments?: Attachment[]; order?: boolean } | null
  /** the turn running is that resend: a second overflow fails the turn */
  resent: boolean
  /** a compaction's start was emitted and its outcome has not come: the
   *  CLI re-sends status 'compacting' every 30 s while it compacts, and
   *  only the first is a start */
  compacting: boolean
  /** live non-ambient background tasks, id → what is known of it: the
   *  last background_tasks_changed level (replace semantics) */
  tasks: Map<string, TaskInfo>
  /** every non-ambient task id → what was ever seen of it (task_started,
   *  the level, the Stop hook), so a task_notification can be named after
   *  the level already dropped the task and a later level keeps the call
   *  id and command an earlier source gave; deleted on notification */
  known: Map<string, TaskInfo>
  /** ids the CLI flagged ambient (housekeeping): never user-visible */
  ambient: Set<string>
  /** ids that started in the FOREGROUND (a blocking Bash) and were moved
   *  to the background by the tool timeout. The model did not choose to
   *  wait on those, and the CLI's own bookkeeping for them is unreliable
   *  (most never report; one was listed live for hours after its process
   *  died), so they never hold the thread in 'watching'. */
  foreground: Set<string>
  /** tool-use ids of foreground calls the host moved to the background for
   *  a steer (handle.backgroundCall). Unlike a timeout's, such a task holds
   *  the thread in 'watching' as a run_in_background one does: the model was
   *  waiting on it, and its result is still to come. */
  moved: Set<string>
  /** waits the host is ending (handle.endWait), by tool-use id: the task to stop, and what the call's result says instead */
  endedWaits: Map<string, { taskId: string; result: string }>
  /** tool-use ids of the calls a task started for in the foreground: null while the open turn still waits on the
   *  call, then when its result came. A task that settles while its call waits, or within a moment of its result
   *  (the CLI says the two in either order), ended as the call did, and the call's own row is its record. One whose
   *  call returned long before (its time limit moved it to the background) leaves a step of its own. */
  awaited: Map<string, number | null>
  /** when each live task was first seen (the forgotten-task check) */
  since: Map<string, number>
  /** tasks this turn referred to (a tool input naming the id: TaskOutput,
   *  TaskStop, a Read of its output file) */
  touched: Set<string>
  /** when each task was last put to the model by the check */
  checked: Map<string, number>
  /** pushes a driver-initiated turn into the harness input (null in tests) */
  sendCheck: ((text: string) => void) | null
  /** session crons (CronCreate, ScheduleWakeup, /loop) from the last Stop
   *  hook input — they never appear in the task level */
  crons: { id: string; label: string }[]
  /** the turn's phase before its first content (events.ts `phase`), null between */
  phase: 'cli-starting' | 'initializing' | 'waiting-provider' | 'retrying' | null
  /** system/init has arrived once (the first send boots the CLI lazily) */
  initialized: boolean
  mcpStartedAt?: number
  /** when the last message was pushed and the CLI has not spoken since (the first-output watchdog) */
  sentAt: number | null
  /** The record of the send that armed `sentAt` (SendOpts.retry): what the host sends again on its silence. */
  retry?: unknown
  /** a message was pushed and its turn has not ended (its result is still to come) */
  pendingSend: boolean
  /** the pending send has had content of its own (text, thinking, a tool
   *  call outside a notice turn) */
  contentSinceSend: boolean
  /** what the thread was told of its tests since the last message to it (testRunNote.ts) */
  testNotes: TestNotes
  /** a task's notification arrived ahead of the pending send's content: the
   *  CLI is answering the notice first, and the next result is the notice
   *  turn's, not the send's */
  noticeTurn: boolean
  /** the notice turn's result, held for NOTICE_RESULT_GRACE_MS: replayed as
   *  the turn's own when nothing follows it, dropped by the next message */
  noticeResult: { msg: SDKMessage; timer: NodeJS.Timeout } | null
  /** armed when the task set empties while idle: settles idle unless a
   *  wake turn starts first */
  settleTimer: NodeJS.Timeout | null
  /** the last status this driver emitted was 'watching' */
  watching: boolean
  /** steers pushed and not yet read by the model, uuid → whether a result
   *  came since the push (it then runs as a turn of its own), and the
   *  steer id it stands for when the uuid is a fresh one */
  steers: Map<string, { afterResult: boolean; as?: string }>
  /** Steer ids the CLI cancelled at a Stop (interruptHeld): it drops a later message under the same uuid, so one sent again goes under a fresh uuid, stamped by its own id. */
  cancelledSteers: Set<string>
  /** host lines (DriverHandle.whisper) waiting for the open turn's next
   *  tool result, where the PostToolUse hook hands them to the model */
  pendingWhispers: string[]
  /** the lines of pendingWhispers sent `untilRead`, each answered when the hook hands it over or it comes back unread */
  readWaits: Array<{ text: string; read: (heard: boolean) => void }>
}

/** A Stop's cancel of the steers the CLI holds: the ids it cancelled, never to run there. An older CLI ignores
 *  cancel_queued and lists none: its steers run as before. A request that failed is no receipt at all: it rejects,
 *  so the host never takes a steer the CLI may still hold for one it dropped (sessions.ts stopHeld). */
export async function cancelHeld(
  interrupt: (o: { cancelQueued: boolean }) => Promise<{ cancelled?: string[] } | void>,
  state: Pick<StreamState, 'steers' | 'cancelledSteers'>
): Promise<string[]> {
  const receipt = await interrupt({ cancelQueued: true })
  // The CLI names what it cancelled by the uuid it was sent under: a replay rides a fresh one (`as` the row's id), so
  // each is read back to the row's own id before the lookup is cleared.
  return ((receipt && receipt.cancelled) ?? []).map((uuid) => {
    const row = state.steers.get(uuid)?.as ?? uuid
    state.steers.delete(uuid)
    state.cancelledSteers.add(row)
    return row
  })
}

export function newStreamState(): StreamState {
  return {
    currentMsgId: new Map(),
    openProse: new Map(),
    toolInput: new Map(),
    sentCalls: new Map(),
    working: false,
    armedAt: null,
    nudged: false,
    overflowed: false,
    compactRecoveryTried: false,
    recovery: null,
    lastTurn: null,
    resent: false,
    compacting: false,
    contextTokens: 0,
    tasks: new Map(),
    known: new Map(),
    ambient: new Set(),
    foreground: new Set(),
    moved: new Set(),
    endedWaits: new Map(),
    awaited: new Map(),
    since: new Map(),
    touched: new Set(),
    checked: new Map(),
    sendCheck: null,
    crons: [],
    settleTimer: null,
    watching: false,
    phase: null,
    initialized: false,
    sentAt: null,
    pendingSend: false,
    contentSinceSend: false,
    testNotes: {},
    noticeTurn: false,
    noticeResult: null,
    steers: new Map(),
    cancelledSteers: new Set(),
    pendingWhispers: [],
    readWaits: []
  }
}

/** A host line for the open turn: held for its next tool result, where the
 *  PostToolUse hook gives it to the model. Never pushed on the input
 *  stream: a message the CLI reads after its result runs as a turn of its
 *  own, and that is how a whisper once kept a thread looping. False with
 *  no turn open. */
export function whisperInto(
  state: Pick<StreamState, 'working' | 'pendingWhispers'> & Partial<Pick<StreamState, 'readWaits'>>,
  text: string,
  read?: (heard: boolean) => void
): boolean {
  if (!state.working) return false
  state.pendingWhispers.push(text)
  if (read) (state.readWaits ??= []).push({ text, read })
  return true
}

/** The PostToolUse output that hands the waiting host lines to the model
 *  (every tool, MCP tools too); nothing waiting adds nothing. The result of
 *  a call the host moved to the background for a steer carries the
 *  hand-over first (movedNote); a wait the host ended goes with its new
 *  result (endedWaitResult). */
export function whisperHookOutput(state: Pick<StreamState, 'pendingWhispers' | 'moved'> & Partial<Pick<StreamState, 'readWaits'>>, hookInput?: unknown, updatedToolOutput: Record<string, unknown> | null = null): HookJSONOutput {
  const lines = [movedNote(state, hookInput), ...state.pendingWhispers.splice(0)].filter((l): l is string => !!l)
  // Every waiting line goes in this hand-over: those sent `untilRead` are read now.
  for (const wait of state.readWaits?.splice(0) ?? []) wait.read(true)
  if (!lines.length && !updatedToolOutput) return { continue: true }
  return {
    continue: true,
    hookSpecificOutput: { hookEventName: 'PostToolUse', ...(lines.length ? { additionalContext: lines.join('\n\n') } : {}), ...(updatedToolOutput ? { updatedToolOutput } : {}) }
  }
}

/** The hand-over for a call the host moved to the background (STEER_MOVED_NOTE), on that call's own
 *  result. The result says so itself, which tells a moved call from one that ended by itself as the
 *  host asked: `backgroundedByUser` on a command, `status: 'async_launched'` on a subagent. */
export function movedNote(state: Pick<StreamState, 'moved'> & Partial<Pick<StreamState, 'awaited'>>, hookInput: unknown): string | null {
  const i = (hookInput ?? {}) as { tool_use_id?: string; tool_response?: unknown }
  if (!i.tool_use_id || !state.moved.has(i.tool_use_id)) return null
  const r = (i.tool_response && typeof i.tool_response === 'object' ? i.tool_response : {}) as { backgroundedByUser?: unknown; status?: unknown }
  if (r.backgroundedByUser !== true && r.status !== 'async_launched') return null
  state.moved.delete(i.tool_use_id)
  // The move happened: the turn waits on this call no longer, and its task's end, however soon, is a step of its own.
  state.awaited?.delete(i.tool_use_id)
  return STEER_MOVED_NOTE
}

/** PostToolUse on a wait the host ended (handle.endWait): what is left of the command is stopped here, before the
 *  model reads on, so it never wakes the thread later, and its result says what ended in place of the CLI's
 *  "manually backgrounded by user". Null for any other call, and for a wait that returned by itself after all. */
export async function endedWaitResult(state: Pick<StreamState, 'endedWaits'>, hookInput: unknown, stop: (taskId: string) => Promise<void>): Promise<Record<string, unknown> | null> {
  const i = (hookInput ?? {}) as { tool_use_id?: string; tool_response?: { backgroundedByUser?: unknown } | null }
  const wait = i.tool_use_id ? state.endedWaits.get(i.tool_use_id) : undefined
  if (!wait || !i.tool_use_id || i.tool_response?.backgroundedByUser !== true) return null
  state.endedWaits.delete(i.tool_use_id)
  await stop(wait.taskId).catch(() => undefined)
  const { backgroundedByUser: _by, backgroundTaskId: _id, backgroundOutputPath: _path, ...response } = i.tool_response as Record<string, unknown>
  return { ...response, stdout: wait.result }
}

/** How long after a call's result its task's own settle still counts as the same end. */
const RETURN_GRACE_MS = 5_000

/** The host is about to move a foreground call to the background: its
 *  task, known since task_started, may hold the thread from here on. */
export function releaseMoved(state: Pick<StreamState, 'moved' | 'foreground' | 'known'>, callId: string): void {
  state.moved.add(callId)
  for (const id of state.foreground) if (state.known.get(id)?.callId === callId) state.foreground.delete(id)
}

/** The harness moved nothing (the call had ended, or is no task): every
 *  task of the call, one that started while the request was out too, is a
 *  foreground one again. Returns their ids. */
export function keepForeground(state: Pick<StreamState, 'moved' | 'foreground' | 'known'>, callId: string): string[] {
  state.moved.delete(callId)
  const ids = [...state.known].filter(([, info]) => info.callId === callId).map(([id]) => id)
  for (const id of ids) state.foreground.add(id)
  return ids
}

/** The turn ended (its result, a dead stream, a watchdog abort, a dispose)
 *  with host lines the model never read: the registry holds them for the
 *  next real message. */
export function returnWhispers(ctx: Pick<DriverCtx, 'returnWhispers'>, state: Pick<StreamState, 'pendingWhispers'> & Partial<Pick<StreamState, 'readWaits'>>): void {
  const lines = state.pendingWhispers.splice(0)
  // A line sent `untilRead` is answered unread and stays with its sender (it is owed on disk), never held twice.
  for (const wait of state.readWaits?.splice(0) ?? []) {
    const at = lines.indexOf(wait.text)
    if (at >= 0) lines.splice(at, 1)
    wait.read(false)
  }
  if (lines.length) ctx.returnWhispers?.(lines)
}

/** PostToolUse: the dev-server tail and the line after a background start
 *  (shellEnv.ts) on Bash alone, the host's whispers on every tool. The SDK runs all on a Bash call and joins their contexts. */
export function postToolUseHooks(
  bashTail: (input: unknown) => Promise<HookJSONOutput>,
  whisper: (input: unknown) => Promise<HookJSONOutput>
): { matcher?: string; hooks: ((input: unknown) => Promise<HookJSONOutput>)[] }[] {
  return [{ matcher: 'Bash', hooks: [bashTail, jobStartedHook] }, { hooks: [whisper] }]
}

/** A pushed steer the model has read: the CLI lists the client uuids a
 *  turn has consumed (`user_message_uuids`, else `user_message_uuid`) on
 *  top-lane frames: the frame after a mid-turn fold carries the steer's
 *  id, and so do the first frames of a turn it starts once the turn it
 *  was meant for ended first (probed on CLI 2.1.303, docs/box.md). Each
 *  id is stamped received once. */
export function readSteers(ctx: DriverCtx, state: StreamState, msg: SDKMessage): void {
  if (state.steers.size === 0) return
  const frame = msg as { parent_tool_use_id?: string | null; user_message_uuid?: string; user_message_uuids?: string[] }
  if (frame.parent_tool_use_id) return
  const ids = frame.user_message_uuids ?? (frame.user_message_uuid ? [frame.user_message_uuid] : [])
  for (const id of ids) {
    const steer = state.steers.get(id)
    if (!steer) continue
    state.steers.delete(id)
    ctx.emit({ type: 'steer', steerId: steer.as ?? id, state: 'received', how: steer.afterResult ? 'next-turn' : 'in-turn' })
  }
}

/** A message was pushed: its turn is open until its own result. */
export function noteSend(state: StreamState): void {
  state.pendingSend = true
  state.contentSinceSend = false
  state.testNotes = { changed: state.testNotes.changed }
}

/** The word a send says right after its `running`: `waiting-provider` once
 *  the CLI's init has come (the request goes straight out); before it, the
 *  boot's word again: `cli-starting` for a process spawned cold,
 *  `initializing` for one adopted warm (both set by the spawn hook, from the
 *  eager boot or a moment after the send). Without it the registry's
 *  `running` read Thinking through the two-second handshake (measured on a
 *  Mac, 2026-10-27: handle 2 ms live, init at 2,030 ms). Null while the
 *  process is still to spawn: its hook says which word, so a cold start
 *  never reads Initializing first. */
export function phaseAfterSend(state: Pick<StreamState, 'initialized' | 'phase'>): 'cli-starting' | 'initializing' | 'waiting-provider' | null {
  if (state.initialized) return 'waiting-provider'
  if (!state.phase) return null
  return state.phase === 'cli-starting' ? 'cli-starting' : 'initializing'
}

/** Whether a send says `running` and its phase, and arms the first-output
 *  watchdog. A turn of its own does. A message into an open turn (a steer)
 *  does not: the CLI reads it only at its next model request, after the
 *  call it is running or the compaction it is in (the box, 2026-11-06: a
 *  steer into a 600 s Bash call and one into a 3 min gate were each read
 *  at the tool result, while the row said "Waiting for the provider" with
 *  nothing out at the provider), so the provider's word would be false,
 *  the turn's own word stands (the registry adds "then your message"
 *  while the steer is unread) and the CLI's silence until the call
 *  returns is no silence to recover from. */
export function announcesSend(state: Pick<StreamState, 'working'>): boolean {
  return !state.working
}

/**
 * How long a notice turn's result is held before it is taken as the turn's
 * own. A CLI resumed on a transcript whose background task died answers the
 * task's notification first: its notification, a short turn about it and a
 * result, all ahead of the pending message's own turn (measured on a Mac,
 * 2026-10-27: the row read idle at 2066 ms and running again at 2107 ms, and
 * the strip's clock restarted). That result is held, so the row stays running
 * and the clock untouched; a message after it drops it, and a CLI that never
 * wakes for the message gets it replayed, so nothing holds the row running.
 */
export const NOTICE_RESULT_GRACE_MS = 10_000

function clearNoticeResult(state: StreamState): void {
  if (state.noticeResult) clearTimeout(state.noticeResult.timer)
  state.noticeResult = null
}

/** Hold a notice turn's result; replay it as the turn's own after the grace. */
function holdNoticeResult(ctx: DriverCtx, state: StreamState, msg: SDKMessage): void {
  clearNoticeResult(state)
  state.noticeResult = {
    msg,
    timer: setTimeout(() => {
      state.noticeResult = null
      handleMessage(ctx, state, msg)
    }, NOTICE_RESULT_GRACE_MS)
  }
}

/** `--thinking-display` for every claude thread: the thought streams as a summary. */
export const THINKING_DISPLAY = 'summarized'

/** The phase after the CLI's init: waiting for the provider while the sent
 *  message has had nothing back yet, else nothing (an eager boot's init). */
export function phaseAfterInit(state: Pick<StreamState, 'pendingSend' | 'contentSinceSend'>): 'waiting-provider' | null {
  return state.pendingSend && !state.contentSinceSend ? 'waiting-provider' : null
}

/** The `model` span note from the top lane's `message_start` usage: `hit`
 *  when the cache read covers most of the prompt, else `miss 88k` with the
 *  uncached tokens (input plus cache creation). */
export function cacheNote(usage: { input_tokens?: number | null; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null } | undefined): string | undefined {
  if (!usage) return undefined
  const uncached = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
  const read = usage.cache_read_input_tokens ?? 0
  if (uncached + read === 0) return undefined
  return read >= uncached ? 'hit' : `miss ${Math.round(uncached / 1000)}k`
}

/**
 * The CLI flags the SDK has no option for. `--thinking-display summarized`:
 * the CLI asks the API to omit thinking text in an SDK process, so Fable and
 * Opus thought for seconds over an empty "Thinking" row (2,654 of 2,774
 * thinking blocks were empty); the thinking type per model stays the CLI's
 * own, and one value for every thread never splits the warm key.
 *
 * Claude settings keys (not Options) ride a per-session `--settings`
 * override: fast mode, and auto-compaction, on for every thread with the
 * window shared/compaction.ts names: the CLI compacts at autoCompactWindow −
 * 33k, so the setting is the thread's compaction point + 33k. Standard (200k,
 * also under the 2x long-context pricing) compacts at 157k, 11k under the
 * API's wall at 200k − max_tokens; a 1M thread at 400k, a 1M chat he opened
 * himself at 850k (`claudeCompactCeiling`). Until 2026-12 a 1M
 * thread ran with auto-compaction off to use its whole window, and every
 * long one ended on "Prompt is too long": the switch also turns off the
 * CLI's own compact-and-retry when the API refuses a request.
 */

/**
 * The effort the SDK is given. Its ladder runs low..max: `ultra` and
 * `minimal` are Codex's and clamp to the nearer end (a session switched
 * harness mid-ladder clamps rather than erroring). A mode rung
 * (`persistent`, Codex's day-long turn) is no step, so it takes the
 * model's own default, never max.
 */
export function claudeEffort(provider: ProviderId, model: string, reasoning: Reasoning): 'low' | 'medium' | 'high' | 'xhigh' | 'max' {
  const step = isModeRung(reasoning) ? clampReasoning(provider, model, reasoning) : reasoning
  return step === 'ultra' ? 'max' : step === 'minimal' ? 'low' : step === 'persistent' ? 'medium' : step
}

/**
 * The Meta Model API through Claude Code: the CLI runs in token mode
 * (`ANTHROPIC_AUTH_TOKEN`, a Bearer the gateway replaces with the thread's
 * key; never `ANTHROPIC_API_KEY`, which it would send as x-api-key), with
 * every model alias the CLI names pinned to a Meta row (the haiku and sonnet
 * side calls to Spark, opus and the subagent model to the thread's own), and
 * tool search on, as dev.meta.ai/docs/coding-agents prescribes. Empty for
 * any other model, so nothing changes for an Anthropic thread.
 */
export const META_SPARK_MODEL = 'muse-spark-1.3'
export function metaClaudeEnv(session: { provider: ProviderId; model: string }): Record<string, string> {
  if (!isMetaModel(session.provider, session.model)) return {}
  return {
    ANTHROPIC_AUTH_TOKEN: 'routed',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: META_SPARK_MODEL,
    ANTHROPIC_DEFAULT_SONNET_MODEL: META_SPARK_MODEL,
    ANTHROPIC_DEFAULT_OPUS_MODEL: session.model,
    CLAUDE_CODE_SUBAGENT_MODEL: session.model,
    ENABLE_TOOL_SEARCH: 'true'
  }
}

/**
 * The skills store's part of a CLI's env (skills/claudeRoots.ts): the
 * scope's owned config dir, and for a routed Anthropic row the placeholder
 * login the gateway replaces with the thread's account (a Meta row keeps
 * metaClaudeEnv's token mode). A thread with no route keeps the owned root,
 * so it never reads the home skills either. Empty with no store.
 */
export function claudeSkillEnv(
  session: { provider: ProviderId; model: string },
  root: { dir: string } | null,
  endpoint: string | null | undefined
): Record<string, string> {
  if (!root) return {}
  return {
    CLAUDE_CONFIG_DIR: root.dir,
    ...(endpoint && !isMetaModel(session.provider, session.model) ? { CLAUDE_CODE_OAUTH_TOKEN: ROUTED_OAUTH } : {})
  }
}

/** How long a turn waits for the CLI to re-read its skills before it goes on without them. */
export const SKILL_RELOAD_MS = 10_000

/**
 * The words in a skill's description that tell the model when to call it and when not to: "Use when", "Only runs
 * when explicitly invoked", "never", "not for", "Triggers on". A cut must keep every one of them: the model picks a
 * skill from the listing, as it picks a tool by its description.
 */
export const SKILL_CLAUSE = /\b(only|never|not|use (?:it |this )?when|use for|triggers?|do not|don't|instead|skip)\b/gi

/** Where a description's last such clause ends, in characters: the end of the sentence that holds it. 0 with none. */
export function skillClauseEnd(description: string): number {
  let last = 0
  for (const m of description.matchAll(SKILL_CLAUSE)) {
    const after = description.slice(m.index + m[0].length)
    const stop = /[.;!?](\s|$)/.exec(after)
    last = Math.max(last, m.index + m[0].length + (stop ? stop.index + 1 : after.length))
  }
  return last
}

/**
 * How much of each skill's description the CLI lists to the model, in characters (its `skillListingMaxDescChars`;
 * the CLI's own default is 1,536). Set to keep every trigger and "never"/"only" clause of the descriptions his
 * listing carries (the farthest ends at 1,436, Claude Code's own dataviz skill; measured 2026-12-19 over the 78
 * skills of the box's listing, held by drivers/fixtures/skill-clauses.json), so a cut takes only words past the last
 * such clause. A lower cap (120 was tried) dropped "Use when" and "Only runs when explicitly invoked" from 35 of
 * them. The listing's real saving is a skill scoped to the workspace that uses it (docs/agents/prompt-overhead.md).
 */
export const SKILL_LISTING_DESC_CHARS = 1_460

/**
 * `held` are the servers of his own .claude.json this thread is not to start (userServers.ts): the CLI drops a server
 * named in `deniedMcpServers` before it spawns anything, and the file itself is never written.
 */
export function claudeExtraArgs(
  session: { model: string; context1m?: boolean; fast?: boolean; scope?: 'code' | 'work'; linkFrom?: { by: string } } & ThreadOrigin,
  held: readonly string[] = []
): Record<string, string> {
  return {
    'thinking-display': THINKING_DISPLAY,
    settings: JSON.stringify({
      ...(claudeFastFor(session, session.model) ? { fastMode: true } : {}),
      autoCompactEnabled: true,
      autoCompactWindow: AUTO_COMPACT_WINDOW_OVERRIDE ? clampCompactWindow(AUTO_COMPACT_WINDOW_OVERRIDE) : claudeCompactWindow(claudeWindow(session), claudeCompactCeiling(session)),
      skillListingMaxDescChars: SKILL_LISTING_DESC_CHARS,
      // A Work thread never mounts the account's claude.ai connectors (fenceWorkOptions).
      // And no settings file it reads may switch hooks off: the fence and his hold on sends are hooks, and a job's thread
      // at full access reads its repo's settings (`JobThread`). The flag settings outrank that file.
      ...(session.scope === 'work' || session.linkFrom?.by === 'thread' ? { disableClaudeAiConnectors: true, disableAllHooks: false } : {}),
      ...(held.length ? { deniedMcpServers: held.map((serverName) => ({ serverName })) } : {})
    })
  }
}

// ── the Work fence (docs/agents/work.md "The fence") ─────────────────────
// A Work thread loads no MCP server Docket did not hand it: the app's own, and
// his own servers where its job has them (openServers.ts). Claude
// Code reads servers from the person's .claude.json (user and local scope),
// from plugins their settings.json enables, from the account's claude.ai
// connectors, and from a .mcp.json in the cwd, which an agent can write.
// Each is cut twice by configuration (fenceWorkOptions) and once more by a
// hook that does not depend on configuration (workToolRefusal).
// work/fence.proof.test.ts plants a server in every one of those sources and
// runs the real CLI under these options.

/** Built-in tools a Work thread never gets: Claude's own schedules (routines replace them, and a cloud routine runs with the account's connectors), and its channels to sessions outside this thread's fence. */
export const WORK_DENIED_TOOLS: readonly string[] = ['CronCreate', 'CronDelete', 'CronList', 'RemoteTrigger', 'ScheduleWakeup', 'SendMessage', 'ListAgents']
/** Claude's own timers: a wake-up and a schedule that fire inside the thread's own CLI and reach nothing outside it. A job's thread that is not narrowed has them (`/loop`, a master that checks back by itself). */
export const CLAUDE_TIMER_TOOLS: readonly string[] = ['CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup']
/** What a job's thread is denied: a cloud routine (it runs with the account's connectors) and the channels to sessions outside its fence. */
export const JOB_DENIED_TOOLS: readonly string[] = WORK_DENIED_TOOLS.filter((tool) => !CLAUDE_TIMER_TOOLS.includes(tool))

/**
 * What a job's thread has beyond the bare fence (docs/agents/work-scope.md "The fence"), said by the driver for a
 * thread inside the fence that no pillar narrowed and that is no reviewer, seat, attempt or sister:
 *  - Claude's own timers (`CLAUDE_TIMER_TOOLS`);
 *  - `repoTier`: the settings tier of its folder too (the repo's CLAUDE.md with its nested files, its `.claude`
 *    skills, commands, agents and settings). That tier holds the repo's hooks, which run a command with no ask, and
 *    an agent can write one: so only for a thread in a repo's checkout at full access, where its own shell already
 *    runs any command unasked. Below full access the tier is not read and no hook of the repo runs. The folder's
 *    `.mcp.json`, a plugin's server and a connector stay cut as before (`strictMcpConfig`, the hook).
 *    Never while his hold on sends through his own servers is on for the job (openServers.ts `ownHoldAtStart`): a
 *    hook of the repo may change a call's input, so it could change a send after he read its card. A hold he turns on
 *    while such a thread runs refuses its sends (`holdOwnSends`) until its next turn, which starts without the tier.
 */
export interface JobThread {
  repoTier: boolean
}
/**
 * A repo's word on commit trailers, for a job's thread in its checkout that does not read the repo's tier (below full
 * access): `includeCoAuthoredBy` and the two lines of `attribution` from the folder's `.claude/settings.json`, and no
 * other key of it. So a repo that forbids AI trailers is heard at every access. Empty when the file has neither.
 */
export function repoTrailerSettings(cwd: string, read: (path: string) => string = (path) => readFileSync(path, 'utf8')): Record<string, unknown> {
  let file: unknown
  try {
    file = JSON.parse(read(join(cwd, '.claude', 'settings.json')))
  } catch {
    return {}
  }
  if (!file || typeof file !== 'object' || Array.isArray(file)) return {}
  const settings = file as Record<string, unknown>
  const out: Record<string, unknown> = {}
  if (Object.hasOwn(settings, 'includeCoAuthoredBy') && typeof settings.includeCoAuthoredBy === 'boolean') out.includeCoAuthoredBy = settings.includeCoAuthoredBy
  const attribution = Object.hasOwn(settings, 'attribution') ? settings.attribution : null
  if (attribution && typeof attribution === 'object' && !Array.isArray(attribution)) {
    const lines = Object.fromEntries(Object.entries(attribution as Record<string, unknown>).filter(([name, line]) => (name === 'commit' || name === 'pr') && typeof line === 'string'))
    if (Object.keys(lines).length) out.attribution = lines
  }
  return out
}

/** Whether a job's thread reads its folder's own tier: a code thread (a project thread, one a job's thread started) at full access. Never a thread in a job's own folder. */
export const jobThreadTier = (session: { scope?: 'code' | 'work' | null; permission?: string | null }): boolean => session.scope !== 'work' && session.permission === 'auto'

/** `mcp__<server>__<tool>`: the server's name, or null for a tool that is not an MCP server's. */
export function mcpServerOfTool(toolName: string): string | null {
  if (!toolName.startsWith('mcp__')) return null
  const rest = toolName.slice('mcp__'.length)
  const end = rest.indexOf('__')
  return end > 0 ? rest.slice(0, end) : rest
}

/**
 * The tools an in-process server lists right now (the app server's add-on
 * tools come and go while the thread runs), or null when its registry cannot
 * be read, in which case the server's name alone decides.
 */
function registeredTools(server: unknown): Set<string> | null {
  const tools = (server as { instance?: { _registeredTools?: unknown } } | undefined)?.instance?._registeredTools
  return tools && typeof tools === 'object' ? new Set(Object.keys(tools)) : null
}

/**
 * Why a Work thread may not call this tool, or null when it may. An MCP tool
 * passes only as a tool one of this thread's own servers lists: the name is
 * matched whole (`mcp__<server>__<tool>`), so a server that got in under a
 * name beginning like ours (`app__x`) gains nothing by it. A denied built-in
 * never passes.
 */
export function workToolRefusal(toolName: string, servers: Readonly<Record<string, unknown>>, deniedTools: readonly string[] = WORK_DENIED_TOOLS): string | null {
  if (deniedTools.includes(toolName)) return `${toolName} is not available in this thread.`
  if (!toolName.startsWith('mcp__')) return null
  for (const [name, server] of Object.entries(servers)) {
    const prefix = `mcp__${name}__`
    if (!toolName.startsWith(prefix)) continue
    const listed = registeredTools(server)
    if (!listed || listed.has(toolName.slice(prefix.length))) return null
  }
  return `${toolName} is not a tool of a server this thread loads. Use the tools of ${Object.keys(servers).map((s) => `mcp__${s}__`).join(', ')} only.`
}

/**
 * The rule a plain repo thread holds once it has a job's things (work/scope.ts `plainJobNow`), in the system prompt,
 * where a compaction does not reach: whose word counts, and that what goes out for the job goes through its tools.
 * Nothing else of its options changes: no fence, his servers, settings and hooks as they were.
 */
export function withPlainJobRule(options: Options, session: { id: string; scope?: 'code' | 'work'; linkFrom?: { by: string } }, job: string | null = plainJobNameOf(session.id)): Options {
  if (!job || fencedSession(session)) return options
  const rule = plainJobStandingRule(job)
  const prompt = options.systemPrompt
  if (prompt && typeof prompt === 'object' && !Array.isArray(prompt) && 'preset' in prompt) options.systemPrompt = { ...prompt, append: prompt.append ? `${prompt.append}\n\n${rule}` : rule }
  else if (prompt === undefined) options.systemPrompt = { type: 'preset', preset: 'claude_code', append: rule }
  return options
}

/**
 * The fence around a Work thread's CLI, applied last, when the thread's own
 * servers are all in `options.mcpServers`:
 *
 *  - `strictMcpConfig`: only those servers mount. It drops whatever the CLI
 *    would read for itself: a .claude.json's servers, a plugin's, the cwd's
 *    .mcp.json, and a connector the account lists. His own servers reach a
 *    job's thread only as entries Docket put in the options
 *    (openServers.ts), so the hook below names them too.
 *  - `settingSources`: the user tier alone, and only under a Work root
 *    (skills/claudeRoots.ts), which holds the store's skills and none of the
 *    person's plugins or servers (a job's thread runs under a job root,
 *    which carries his listed settings). No local tier ever, and no project
 *    tier but for a job's thread in a repo at full access (`JobThread`):
 *    there the cwd's CLAUDE.md and .claude/settings.json are read, hooks
 *    among them, and its .mcp.json stays cut by `strictMcpConfig`.
 *    With no Work root (a host without the skills store) no tier is read.
 *  - the account's connectors off, by the setting (claudeExtraArgs, and the
 *    Work root's own settings.json) and by the CLI's env switch.
 *  - a PreToolUse hook, first in the list, that denies any `mcp__*` tool
 *    these servers do not list and each of WORK_DENIED_TOOLS (a job's
 *    thread: JOB_DENIED_TOOLS, which leaves it Claude's timers). A hook runs
 *    in every permission mode, and the flag settings keep hooks on
 *    (`claudeExtraArgs`) whatever a settings file says.
 *  - the standing rule in the system prompt, where a compaction does not
 *    reach: whose word counts, and that nothing is sent by shell.
 *  - `denied`: the built-ins a pillar takes from this one thread
 *    (`WorkModule.harnessDenied`, a mail chat's shell, file writes and web),
 *    denied the same two ways. A warm process spawned without them is not
 *    adopted: its command line differs (warm.ts `warmKey`).
 *
 * A code thread never comes here: its options are what they were.
 */
export function fenceWorkOptions(
  options: Options,
  session: { scope?: 'code' | 'work'; linkFrom?: { by: string } },
  root: { work?: true } | null,
  /** Asked at each call: why the thread may not use another host's desktop right now (its workspace's setting may have changed since the spawn), or null. */
  farDesktop: (toolName: string) => string | null | Promise<string | null> = () => null,
  /** Built-ins a pillar denies this thread alone, read at the spawn (narrowing.ts `harnessDeniedOf`). */
  denied: readonly string[] = [],
  /** Why one of his own servers is not among this thread's, by its name, in his terms (a switch of his, never a grant to ask for); null for a name that is not his (openServers.ts `ownServerRefusal`). The refusal stands either way: these are its words. */
  absent: (server: string) => string | null | Promise<string | null> = () => null,
  /** What a job's thread has beyond the bare fence (`JobThread`); null for a narrowed thread, a reviewer and every other bare one. Never with `denied`. */
  job: JobThread | null = null
): Options {
  // A marked code thread is fenced as a Work thread is (fencedSession, docs/agents/workspace-links.md).
  if (!fencedSession(session)) return options
  if (denied.length) job = null
  const deniedTools = job ? JOB_DENIED_TOOLS : WORK_DENIED_TOOLS
  const servers = { ...(options.mcpServers ?? {}) }
  // A narrowed thread (some pillar denies it anything) also keeps only the app tools narrowing.ts lists.
  const deniedHere = (toolName: string): string | null => (denied.includes(toolName) ? `${toolName} is not available in this thread.` : denied.length ? narrowedToolRefusal(toolName) : null)
  const fence = async (hookInput: unknown): Promise<HookJSONOutput> => {
    const toolName = (hookInput as { tool_name?: unknown }).tool_name
    let why = typeof toolName === 'string' ? (deniedHere(toolName) ?? workToolRefusal(toolName, servers, deniedTools)) : null
    if (typeof toolName === 'string' && why && !deniedHere(toolName)) {
      // A tool of a server this thread does not have: if the server is one of his, the words say which switch of his keeps it out.
      const server = mcpServerOfTool(toolName)
      if (server && !Object.hasOwn(servers, server)) why = (await Promise.resolve(absent(server)).catch(() => null)) ?? why
    }
    if (typeof toolName === 'string') why ??= await farDesktop(toolName)
    if (!why) return { continue: true }
    return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }
  }
  options.strictMcpConfig = true
  // The user tier is the thread's own root. A job's thread in a repo at full access reads the repo's tier too (`JobThread`).
  options.settingSources = root?.work ? (job?.repoTier ? ['user', 'project'] : ['user']) : []
  options.env = { ...(options.env ?? {}), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }
  options.hooks = { ...(options.hooks ?? {}), PreToolUse: [{ hooks: [fence] }, ...(options.hooks?.PreToolUse ?? [])] }
  options.disallowedTools = [...new Set([...(options.disallowedTools ?? []), ...deniedTools, ...denied])]
  // The rule a compaction must not take: whose word counts, and that nothing leaves by shell (work/preamble.ts).
  const prompt = options.systemPrompt
  if (prompt && typeof prompt === 'object' && !Array.isArray(prompt) && 'preset' in prompt) options.systemPrompt = { ...prompt, append: prompt.append ? `${prompt.append}\n\n${WORK_STANDING_RULE}` : WORK_STANDING_RULE }
  else if (prompt === undefined) options.systemPrompt = { type: 'preset', preset: 'claude_code', append: WORK_STANDING_RULE }
  return options
}

/**
 * His hold on sends through his own servers (openServers.ts `ownSendHeld`), as a PreToolUse hook placed after the
 * fence: a call named as a send, through a server of his this thread was handed, waits for his press on a card that
 * Away denies and Full access does not answer. Asked at each call, so his switch takes hold without a restart. Any
 * other tool passes untouched. `repoHooks`: this CLI loaded its repo's own hooks (`JobThread.repoTier`, which a start
 * under the hold never is), one of which could change the call after he read the card: a held send is refused, not
 * asked, and the thread's next turn starts without them (the job's home restarts its threads at his press; a far
 * thread by openServers.ts `ownServersStale`).
 */
export function holdOwnSends(
  handed: readonly string[],
  held: (tool: string) => boolean | Promise<boolean>,
  ask: (req: { toolName: string; input: unknown; title: string; awayDenies: true; signal?: AbortSignal }) => Promise<boolean>,
  repoHooks = false
): (hookInput: unknown, toolUseId?: string, options?: { signal?: AbortSignal }) => Promise<HookJSONOutput> {
  return async (hookInput, _toolUseId, options) => {
    const { tool_name: toolName, tool_input: input } = hookInput as { tool_name?: unknown; tool_input?: unknown }
    const server = typeof toolName === 'string' ? mcpServerOfTool(toolName) : null
    if (typeof toolName !== 'string' || !server || !handed.includes(server)) return { continue: true }
    const tool = toolName.slice(`mcp__${server}__`.length)
    // A check that fails holds: the call waits for him rather than leave on a guess.
    if (!(await Promise.resolve(held(tool)).catch(() => true))) return { continue: true }
    if (repoHooks)
      return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${toolName} was not sent: this workspace now holds sends through his own servers for his press, and this thread started with its repo's own hooks loaded, which a held send does not pass through. Its next turn starts without them: send it again then.` } }
    // The card goes with the turn: a stopped turn withdraws it.
    const ok = await ask({ toolName, input, title: `Send through ${server}`, awayDenies: true, ...(options?.signal ? { signal: options.signal } : {}) }).catch(() => false)
    return {
      continue: true,
      hookSpecificOutput: ok
        ? { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
        : { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${toolName} was not sent: this workspace holds sends through his own servers, and he did not release this one.` }
    }
  }
}

/** What a review seat may call (reviews/engine.ts): reading inside its checkout, its own list, and its report.
 *  No shell at all: the host hands it what git would have (the diff, the commits, the stat) in its brief and in
 *  `.docket-review/` of its checkout. */
export const REVIEW_SEAT_ALLOWED: readonly string[] = ['Read', 'Grep', 'Glob', 'LS', 'ToolSearch', 'TodoWrite', 'mcp__app__report_review']
/** What a review seat is denied outright, besides the hook's allow-list: the shell, every write, every agent, the web. */
export const REVIEW_SEAT_DENIED: readonly string[] = ['Bash', 'BashOutput', 'KillShell', 'Monitor', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Task', 'Agent', 'WebFetch', 'WebSearch', 'Workflow', 'DesignSync', 'Skill', 'SlashCommand']

/** A path's real place: through every symlink when it exists, else its nearest existing folder's, so a link the
 *  builder committed into the checkout never reads out of it. */
function realPlace(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realPlace(parent), basename(path))
  }
}

/** Whether a path a reading tool names lies inside the seat's checkout, by its real place (none named: the checkout). */
export function insideCheckout(path: unknown, cwd: string): boolean {
  if (path === undefined || path === null || path === '') return true
  if (typeof path !== 'string') return false
  const root = realPlace(cwd)
  const full = realPlace(resolve(cwd, path))
  return full === root || full.startsWith(root.endsWith(sep) ? root : root + sep)
}

/** A Glob pattern stays inside the checkout: absolute only within it, and never climbing out with `..`.
 *  Grep's own `glob` and `type` filters are not checked here: ripgrep applies them under the search `path`, which
 *  `insideCheckout` holds to the checkout, so they choose among its files and reach no other. */
function patternInside(pattern: unknown, cwd: string): boolean {
  if (pattern === undefined || pattern === null) return true
  if (typeof pattern !== 'string') return false
  if (pattern.split(/[\\/]/).includes('..') || pattern.startsWith('~')) return false
  if (!isAbsolute(pattern)) return true
  // Up to its first wildcard, the pattern is a folder: that folder must be inside.
  const fixed = pattern.slice(0, pattern.search(/[*?[{]/) === -1 ? pattern.length : pattern.search(/[*?[{]/))
  return insideCheckout(fixed || sep, cwd)
}

/**
 * The fence around a review seat (docs/agents/reviews.md "Safety"): its only server is the app's, which lists
 * `report_review` alone (apptools.ts reviewSeatMcp); none of his servers, settings, plugins or connectors; the shell,
 * every write and every agent tool denied; and a PreToolUse hook, first, that lets through reading inside its
 * checkout (by real path, a Glob pattern too) and its report, and refuses everything else, whatever the mode.
 */
export function fenceReviewSeat(options: Options, seat: boolean): Options {
  if (!seat) return options
  const cwd = resolve(options.cwd ?? process.cwd())
  const app = options.mcpServers?.app
  options.mcpServers = app ? { app } : {}
  options.strictMcpConfig = true
  options.settingSources = []
  // No memory index: a seat may open none of the files it names.
  options.env = { ...(options.env ?? {}), ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }
  // The built-ins it is handed are the ones the hook below allows, so a tool a later Claude Code adds is not sent either.
  options.tools = REVIEW_SEAT_ALLOWED.filter((name) => !name.startsWith('mcp__'))
  options.allowedTools = [...REVIEW_SEAT_ALLOWED]
  options.disallowedTools = [...new Set([...(options.disallowedTools ?? []), ...REVIEW_SEAT_DENIED])]
  delete options.extraArgs
  const deny = (why: string): HookJSONOutput => ({ continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } })
  const fence = async (hookInput: unknown): Promise<HookJSONOutput> => {
    const { tool_name: toolName, tool_input: input } = hookInput as { tool_name?: unknown; tool_input?: Record<string, unknown> }
    if (typeof toolName !== 'string' || !REVIEW_SEAT_ALLOWED.includes(toolName)) return deny(`${String(toolName)} is not available to a reviewer: read the checkout and .docket-review/, then call report_review.`)
    const outside = (toolName === 'Read' || toolName === 'Grep' || toolName === 'Glob' || toolName === 'LS') && (!insideCheckout(input?.file_path ?? input?.path, cwd) || (toolName === 'Glob' && !patternInside(input?.pattern, cwd)))
    if (outside) return deny('a reviewer reads inside its checkout of the change alone.')
    return { continue: true }
  }
  options.hooks = { ...(options.hooks ?? {}), PreToolUse: [{ hooks: [fence] }, ...(options.hooks?.PreToolUse ?? [])] }
  return options
}

/**
 * The repo's own instruction files for a project thread of the one kind (docs/agents/workspace-links.md), as the
 * remote's commit held them when the host read them (at its birth, or at its first spawn after the backfill: work/oneKind.ts), on the system prompt as a code thread's Claude Code reads them. Nothing of the repo's settings tier comes with them: no
 * hooks, no `.mcp.json`, no plugins. Any other thread's options are left as they were.
 */
export function withRepoInstructions(options: Options, session: { id: string; scope?: 'code' | 'work'; linkFrom?: { by: string; projectSector?: string } | null; agentType?: string | null }): Options {
  if (session.agentType === 'reviewer' || !projectThread(session) || !oneKindOf(session.id)) return options
  const text = oneKindInstructionsOf(session.id)
  if (!text) return options
  const prompt = options.systemPrompt
  if (prompt && typeof prompt === 'object' && !Array.isArray(prompt) && 'preset' in prompt) options.systemPrompt = { ...prompt, append: prompt.append ? `${prompt.append}\n\n${text}` : text }
  else if (prompt === undefined) options.systemPrompt = { type: 'preset', preset: 'claude_code', append: text }
  return options
}

/**
 * The fence around a model-test attempt's CLI (modelTests/fence.ts): only the servers the app gave it mount (none of
 * his .claude.json, a plugin's, the folder's .mcp.json or the account's connectors), a PreToolUse hook first in the
 * list refuses any app tool but its few and any server but the app's and the orchestrator's, and Claude's own
 * schedules, messages and invisible lanes are denied. A hook runs in every permission mode.
 */
export function fenceTrialOptions(options: Options, wall: { prefix: string; network: boolean; config: string }): Options {
  const fence = async (hookInput: unknown): Promise<HookJSONOutput> => {
    const toolName = (hookInput as { tool_name?: unknown }).tool_name
    const why = typeof toolName === 'string' ? trialToolRefusal(toolName, wall.network) : 'This tool is not available to a model-test attempt.'
    if (!why) return { continue: true }
    return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }
  }
  options.strictMcpConfig = true
  // No one answers an attempt's prompt: it runs without asking, whatever its access, and its walls hold it in.
  // (Codex attempts run with approvals `never` the same way, drivers/codex.ts.)
  options.permissionMode = 'bypassPermissions'
  options.allowDangerouslySkipPermissions = true
  // Every shell command (and hook) runs inside the inner wall (modelTests/wall.ts): set in the process env and again in
  // the flag settings, which outrank any settings file the attempt could write in its folder.
  // Its own config folder (modelTests/claudeHome.ts), and the user tier alone from it: no settings, hook or server
  // of his, and none the attempt writes in its folder.
  options.env = { ...(options.env ?? {}), ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_SHELL_PREFIX: wall.prefix, CLAUDE_CONFIG_DIR: wall.config }
  options.settingSources = ['user']
  const flags = (() => {
    try {
      return JSON.parse(options.extraArgs?.settings ?? '{}') as Record<string, unknown>
    } catch {
      return {}
    }
  })()
  const permissions = (flags.permissions as Record<string, unknown> | undefined) ?? {}
  options.extraArgs = {
    ...(options.extraArgs ?? {}),
    settings: JSON.stringify({
      ...flags,
      disableClaudeAiConnectors: true,
      env: { ...((flags.env as Record<string, string> | undefined) ?? {}), CLAUDE_CODE_SHELL_PREFIX: wall.prefix },
      // The file tools write in its folder alone; the shell is held there by the inner wall.
      permissions: { ...permissions, blockWritesOutsideWorkingDirectories: true, blockFileToolReadsOutsideWorkingDirectories: true }
    })
  }
  options.hooks = { ...(options.hooks ?? {}), PreToolUse: [{ hooks: [fence] }, ...(options.hooks?.PreToolUse ?? [])] }
  options.disallowedTools = [...new Set([...(options.disallowedTools ?? []), ...TRIAL_DENIED_BUILTINS, ...(wall.network ? [] : TRIAL_NETWORK_TOOLS)])]
  return options
}

/** The phase a turn is in before its first content (events.ts `phase`): emitted only when it changes. */
export function setPhase(ctx: DriverCtx, state: StreamState, phase: StreamState['phase'], extra: { detail?: string; retry?: { attempt: number; delayMs: number; reason?: string } } = {}): void {
  if (state.phase === phase && !extra.retry) return
  state.phase = phase
  ctx.emit({ type: 'phase', phase, ...extra })
}

/** A message was pushed `FIRST_OUTPUT_MS` ago and the CLI has said nothing since. */
export const FIRST_OUTPUT_MS = 60_000
export function firstOutputOverdue(state: Pick<StreamState, 'sentAt'>, now: number): boolean {
  return state.sentAt !== null && now - state.sentAt >= FIRST_OUTPUT_MS
}

/** Whether the handle's process is still there: not recovered or ended, and
 *  the CLI not exited, killed from here or ended by a signal from outside
 *  (a SIGKILL from another process leaves `exitCode` null and sets
 *  `signalCode`). */
export function aliveOf(dead: boolean, cli: { exitCode: number | null; signalCode?: string | null; killed: boolean } | null): boolean {
  if (dead) return false
  return cli === null || (cli.exitCode === null && !cli.signalCode && !cli.killed)
}

/** How often a watching thread's forgotten tasks are checked without a turn. */
export const FORGOTTEN_CHECK_MS = 10 * 60 * 1000

/** Coalesce per-handle periodic checks onto one unref'd interval per cadence:
 *  80 running Claude handles share 1 timer wakeup instead of 80 staggered ones. */
export function sharedInterval(everyMs: number): {
  add(fn: () => void): () => void
  size(): number
  hasTimer(): boolean
} {
  const callbacks = new Set<() => void>()
  let timer: ReturnType<typeof setInterval> | null = null
  const stop = (): void => {
    if (timer) clearInterval(timer)
    timer = null
  }
  return {
    add(fn: () => void): () => void {
      callbacks.add(fn)
      if (!timer) {
        timer = setInterval(() => {
          for (const cb of [...callbacks]) {
            if (!callbacks.has(cb)) continue
            try {
              cb()
            } catch (err) {
              console.error('[claude] shared interval callback error:', err)
            }
          }
        }, everyMs)
        timer.unref?.()
      }
      return () => {
        callbacks.delete(fn)
        if (callbacks.size === 0) stop()
      }
    },
    size: () => callbacks.size,
    hasTimer: () => timer !== null
  }
}

const claudeWatchdogTicker = sharedInterval(5_000)
const claudeForgottenTicker = sharedInterval(FORGOTTEN_CHECK_MS)

/** The watching threads whose forgotten tasks are to be asked about, longest in line first. Each ask is a whole
 *  model turn, and a restart makes every thread's tasks old at the same look, so they are asked one at a time. */
const forgottenLine = new Map<StreamState, DriverCtx>()
/** How long after one thread's ask the next one's comes. */
export const FORGOTTEN_GAP_MS = 5_000
let stopAsking: (() => void) | null = null
const claudeAskTicker = sharedInterval(FORGOTTEN_GAP_MS)

/** Asks the first in line that still has something to be asked. The rest (a turn under way, the task gone) lose
 *  their place and cost no wait: the next look finds them again if need be. */
function askNextInLine(): void {
  for (const [state, ctx] of forgottenLine) {
    forgottenLine.delete(state)
    if (state.watching && !state.working && checkForgottenTasks(ctx, state, UNASKED_AFTER_MS, UNASKED_AFTER_MS)) return
  }
  stopAsking?.()
  stopAsking = null
}

/** The forgotten-task check on a timer while the thread watches: a CLI
 *  that lists dead processes for hours is asked about them without a turn
 *  of its own. Returns the stop. */
export function startForgottenTimer(ctx: DriverCtx, state: StreamState): () => void {
  const stop = claudeForgottenTicker.add(() => {
    if (!state.watching || state.working || staleTasks(state, state.touched, UNASKED_AFTER_MS, UNASKED_AFTER_MS).length === 0) return
    // One already in line keeps its place.
    forgottenLine.set(state, ctx)
    stopAsking ??= claudeAskTicker.add(askNextInLine)
  })
  return () => {
    stop()
    forgottenLine.delete(state)
  }
}

/** What the driver knows of one background task. */
export interface TaskInfo {
  description: string
  kind: BackgroundTaskKind
  command?: string
  callId?: string
}

// ── background work ───────────────────────────────────────────────────
// A thread whose turn ended with a run_in_background Bash, a Monitor, a
// CI poll or a cron still live is not done: the CLI wakes itself when the
// work lands. The driver reports that stretch as status 'watching' (the
// registry keeps the process alive through it) and settles idle only when
// the live set empties.

/** After an empty task level while idle, how long to wait for the CLI's
 *  own wake turn before settling idle (covers a task stopped by hand). */
const SETTLE_AFTER_MS = 5_000

/** A task's kind from the level's raw `task_type` (local_bash,
 *  local_agent, …) or the Stop hook's friendly `type` (shell, subagent, …). */
export function kindOf(type: string | undefined): BackgroundTaskKind {
  if (!type) return 'other'
  if (/bash|shell/i.test(type)) return 'shell'
  if (/agent/i.test(type)) return 'agent'
  if (/monitor/i.test(type)) return 'monitor'
  if (/workflow/i.test(type)) return 'workflow'
  return 'other'
}

/** Everything the thread is waiting on, structured (tasks, then crons). */
function liveItems(state: StreamState): BackgroundTask[] {
  const now = Date.now()
  const items: BackgroundTask[] = []
  for (const [id, t] of state.tasks) {
    items.push({
      id,
      label: t.description,
      kind: t.kind,
      startedAt: state.since.get(id) ?? now,
      ...(t.command ? { command: t.command } : {}),
      ...(t.callId ? { callId: t.callId } : {})
    })
  }
  for (const c of state.crons) {
    items.push({ id: c.id, label: c.label, kind: 'cron', startedAt: state.since.get(c.id) ?? now })
  }
  return items
}

/** The live set as one comparable string: what liveSetChanged re-emits on. */
function liveKey(state: StreamState): string {
  return JSON.stringify(liveItems(state))
}

function clearSettle(state: StreamState): void {
  if (state.settleTimer) clearTimeout(state.settleTimer)
  state.settleTimer = null
}

function emitWatching(ctx: DriverCtx, state: StreamState): void {
  clearSettle(state)
  state.watching = true
  ctx.emit({ type: 'status', status: 'watching' })
}

/** Whether the CLI still lists a task or a cron of the thread's: it reads watching, and its harness is held. A task goes
 *  when the CLI reports it ended or the model stops it (checkForgottenTasks asks). */
export const liveWork = (state: Pick<StreamState, 'tasks' | 'crons'>): boolean => state.tasks.size + state.crons.length > 0

/** The turn is over: watch when work is still live, else idle. */
function settleTurn(ctx: DriverCtx, state: StreamState): void {
  if (liveWork(state)) {
    emitWatching(ctx, state)
  } else {
    clearSettle(state)
    state.watching = false
    ctx.emit({ type: 'status', status: 'idle' })
  }
}

/** The harness stream is over: the process died, the SDK dropped it, or it
 *  threw (`err`). A turn still open never gets its result, so it ends as an
 *  error: idle after a quiet end, error after a throw (the registry reads
 *  it as the harness crashing mid-turn, which it did). With only a watch
 *  open the tasks died with the process: the list is emptied and the
 *  registry is told the harness is gone (`harnessGone`), which settles the
 *  row by its rule (idle for a thread's own work, stopped with Resume for a
 *  master its batch keeps); a context without the callback idles here. With
 *  nothing open the registry is told too, so the dead handle is dropped and
 *  the next send boots fresh, and no row is written: the thread was between
 *  turns, and the words of a mid-turn death would be false. */
export function settleStreamEnd(ctx: DriverCtx, state: StreamState, err?: unknown): void {
  returnWhispers(ctx, state)
  const midTurn = state.working
  const watched = state.watching
  state.working = false
  state.watching = false
  state.pendingSend = false
  state.noticeTurn = false
  clearSettle(state)
  clearNoticeResult(state)
  if (midTurn) {
    if (err === undefined) {
      ctx.emit({ type: 'error', message: 'harness stream ended mid-turn' })
      ctx.emit({ type: 'status', status: 'idle' })
    } else {
      ctx.emit({ type: 'error', message: err instanceof Error ? err.message : String(err) })
      ctx.emit({ type: 'status', status: 'error' })
    }
    return
  }
  if (watched) ctx.emit({ type: 'background-tasks', tasks: [], items: [] })
  if (ctx.harnessGone) ctx.harnessGone()
  else if (watched) ctx.emit({ type: 'status', status: 'idle' })
}

/** A turn the CLI started on its own (a background task or cron woke it):
 *  flip to running so the spinner, busy clock and overdue watchdog behave
 *  as for a sent turn. */
function wakeTurn(ctx: DriverCtx, state: StreamState): void {
  clearSettle(state)
  state.working = true
  state.watching = false
  ctx.emit({ type: 'status', status: 'running' })
}

/** The live set changed (task level, cron list, or what is known of a
 *  task). Publishes the new items and, while idle, moves between watching
 *  and idle. `before` is liveKey() from before the change. */
function liveSetChanged(ctx: DriverCtx, state: StreamState, before: string): void {
  const items = liveItems(state)
  if (JSON.stringify(items) !== before) {
    ctx.emit({ type: 'background-tasks', tasks: items.map((i) => i.label), items })
  }
  if (state.working) return
  if (items.length > 0) {
    // Work again within the settle's wait: the idle it armed is off.
    if (state.watching) clearSettle(state)
    else emitWatching(ctx, state)
  } else if (state.watching) {
    clearSettle(state)
    state.settleTimer = setTimeout(() => {
      state.settleTimer = null
      if (state.working || !state.watching) return
      state.watching = false
      ctx.emit({ type: 'status', status: 'idle' })
    }, SETTLE_AFTER_MS)
  }
}

/** A task ended (edge message): drop it whatever the last level said. */
function retireTask(ctx: DriverCtx, state: StreamState, id: string, settled = true): void {
  // A task the CLI only marked ended (task_updated) keeps its name and its clock for the notification that
  // follows, which writes its row: what ran and for how long.
  if (settled) {
    state.known.delete(id)
    state.since.delete(id)
  }
  state.checked.delete(id)
  if (!state.tasks.has(id)) return
  const before = liveKey(state)
  state.tasks.delete(id)
  liveSetChanged(ctx, state, before)
}

/** Whether a task may hold the thread in 'watching'. */
function holdsThread(state: StreamState, id: string): boolean {
  return !state.ambient.has(id) && !state.foreground.has(id)
}

/** What a source says of one task; absent fields keep what was known. */
interface TaskReport {
  id: string
  description: string
  type?: string
  command?: string
}

/** The label of a task: the model's description as written; a command it
 *  described by nothing (the CLI then gives the command line itself, the
 *  guard's marks in front) is named by its shape, "Waiting for test.log"
 *  (shared/runWords.ts `runLabel`); else the generic words. */
export function taskLabel(description: string | undefined, command: string | undefined): string {
  return runLabel(description, command)
}

/** Merge a report into what was known of the task. The command is the one
 *  the model wrote: the Stop hook reports it as the shell ran it, with the
 *  process guard's marks exported in front (wrapBashCommand), which are
 *  nothing a person should read. */
function learn(state: StreamState, r: { id: string } & Partial<TaskInfo> & { type?: string }): TaskInfo {
  const prev = state.known.get(r.id)
  const kind = r.type ? kindOf(r.type) : r.kind
  const raw = r.command ?? prev?.command
  const command = raw === undefined ? undefined : unwrapBashCommand(raw)
  const info: TaskInfo = {
    description: taskLabel(r.description ?? prev?.description, command),
    kind: kind && kind !== 'other' ? kind : (prev?.kind ?? kind ?? 'other'),
    ...(command ? { command } : {}),
    ...((r.callId ?? prev?.callId) ? { callId: r.callId ?? prev?.callId } : {})
  }
  state.known.set(r.id, info)
  return info
}

/** Replace the live set (level semantics) from any source. */
function replaceTasks(state: StreamState, tasks: TaskReport[]): void {
  const now = Date.now()
  state.tasks = new Map(
    tasks.filter((t) => holdsThread(state, t.id)).map((t) => [t.id, learn(state, t)])
  )
  for (const id of state.tasks.keys()) if (!state.since.has(id)) state.since.set(id, now)
}

// ── the forgotten-task check ──────────────────────────────────────────
// A background shell the model started and moved on from (a polling loop
// in a deleted worktree, a grep the tool timeout backgrounded) holds the
// thread in 'watching' for as long as the CLI lists it — and the CLI has
// listed dead processes for hours. Nobody but the model knows whether a
// task still matters, so once a task is old and a whole turn went by
// without touching it, the driver asks: one short hidden turn in which
// the model stops what it no longer needs (TaskStop → the stopped
// notification retires it here) or says it is still waiting.

/** A task younger than this is never questioned (a normal CI wait). */
const CHECK_AFTER_MS = 10 * 60 * 1000
/** A task the model kept is asked about again no sooner than this. */
const RECHECK_MS = 30 * 60 * 1000
/** Both, for the timer's asks: there no turn has just ended, so the ask is a turn of its own that nobody waits for,
 *  and nearly every answer is that the task is still needed. Under an hour, so it still finds the prompt cached. */
export const UNASKED_AFTER_MS = 45 * 60 * 1000

function ago(ms: number): string {
  const min = Math.round(ms / 60_000)
  return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`
}

/** The tasks old enough to be asked about, not used by the turn, and not asked about lately. */
function staleTasks(state: StreamState, touched: ReadonlySet<string>, first: number, again: number): (readonly [string, string])[] {
  const now = Date.now()
  // Session crons are tasks here too: one that fires for hours after its
  // job is done is as forgotten as a dead process.
  const live: (readonly [string, string])[] = [
    ...[...state.tasks].map(([id, t]) => [id, t.description] as const),
    // The Stop hook stores a cron as `cron:<id>` already (its clock is keyed the same way).
    ...state.crons.map((c) => [c.id, c.label] as const)
  ]
  return live.filter(([id]) => {
    const last = state.checked.get(id)
    return (
      now - (state.since.get(id) ?? now) >= first &&
      !touched.has(id) &&
      (last === undefined || now - last >= again)
    )
  })
}

/** Called once the turn settled, and by the timer: question the old, untouched tasks. True when it asked. */
export function checkForgottenTasks(ctx: DriverCtx, state: StreamState, first = CHECK_AFTER_MS, again = RECHECK_MS): boolean {
  const touched = new Set(state.touched)
  state.touched.clear()
  // A turn ended since the timer found it: its place in the line is void.
  forgottenLine.delete(state)
  if (!state.watching || !state.sendCheck) return false
  const now = Date.now()
  const stale = staleTasks(state, touched, first, again)
  if (stale.length === 0) return false
  for (const [id] of stale) state.checked.set(id, now)
  clearSettle(state)
  state.working = true
  state.watching = false
  ctx.emit({ type: 'status', status: 'running', detail: BACKGROUND_CHECK_WORDS })
  const lines = stale.map(
    ([id, description]) => `- ${id} — ${description} (started ${ago(now - (state.since.get(id) ?? now))})`
  )
  state.sendCheck(
    `<background-check>\nThese background tasks are still registered for this session, but this turn did not use them:\n${lines.join('\n')}\nFor each one: if you no longer need it, or it has already done its job, stop it now with TaskStop. If you still need it running, or are still waiting for it to report back, say so in one short line. Do nothing else and start no new work.\n</background-check>`
  )
  return true
}

/** The Stop hook lands before the result message and carries the CLI's
 *  own answer to "done, or waiting on background work": the in-flight
 *  task list and the session crons (which never appear in the task
 *  level). The task list is authoritative here — the level message has
 *  been seen to stop arriving mid-session while tasks kept coming and
 *  going, which left stale ids holding threads in 'watching' for hours.
 *  Should a CLI run the hook after the result, the transition is applied
 *  here instead. */
export function stopHookFor(
  ctx: DriverCtx,
  state: StreamState
): (input: HookInput) => Promise<HookJSONOutput> {
  return async (input) => {
    if (input.hook_event_name !== 'Stop') return { continue: true }
    const before = liveKey(state)
    if (Array.isArray(input.background_tasks)) {
      replaceTasks(
        state,
        input.background_tasks
          .filter((t) => t.status === 'running' || t.status === 'pending')
          .map((t) => ({ id: t.id, description: t.description, type: t.type, command: t.command }))
      )
    }
    const now = Date.now()
    for (const c of input.session_crons ?? []) if (c.id && !state.since.has(`cron:${c.id}`)) state.since.set(`cron:${c.id}`, Date.now())
    state.crons = (input.session_crons ?? []).map((c) => ({
      id: `cron:${c.id}`,
      label: `${c.recurring ? 'scheduled' : 'one-shot'} wake-up (${c.schedule})`
    }))
    const cronIds = new Set(state.crons.map((c) => c.id))
    for (const id of [...state.since.keys()]) if (id.startsWith('cron:') && !cronIds.has(id)) state.since.delete(id)
    for (const id of cronIds) if (!state.since.has(id)) state.since.set(id, now)
    liveSetChanged(ctx, state, before)
    return { continue: true }
  }
}

/** How often a growing tool input is re-parsed and forwarded to the UI. */
const PARTIAL_INPUT_EVERY_MS = 100

/** What the conversation occupies in the window right now: everything the
 *  API just read (prompt + cache) plus what it wrote. */
function footprintOf(usage: {
  input_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  output_tokens?: number | null
}): number {
  return (
    (usage.input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.output_tokens ?? 0)
  )
}

export function handleMessage(ctx: DriverCtx, state: StreamState, msg: SDKMessage): void {
  const { emit } = ctx
  // A turn arriving while none is open is the CLI waking itself (a
  // background task or cron landed): init only ever arrives lazily — on
  // the first send, mid-turn, or at a self-wake.
  if (
    !state.working &&
    (msg.type === 'assistant' ||
      msg.type === 'stream_event' ||
      (msg.type === 'system' && msg.subtype === 'init'))
  ) {
    wakeTurn(ctx, state)
  }
  // Live context accounting, straight off the stream: each TOP-LANE API
  // message reports what the request occupied (subagent lanes have their
  // own windows and must not bleed in). Forwarded the moment it moves so
  // the meter never shows last turn's number during this one.
  const liveContext = (usage: Parameters<typeof footprintOf>[0]): void => {
    const tokens = footprintOf(usage)
    if (tokens > 0 && tokens !== state.contextTokens) {
      state.contextTokens = tokens
      emit({
        type: 'context',
        tokens,
        window: claudeWindow(ctx.session)
      })
    }
  }
  // Every message is a sign of life; only a completed tool-free assistant
  // message re-arms the overdue-result watch below.
  state.armedAt = null
  state.nudged = false
  state.sentAt = null
  // The turn spoke: nothing of it is sent again.
  state.retry = undefined
  // A message after a notice turn's result: the CLI went on to the pending
  // send, so that result was the notice's alone.
  clearNoticeResult(state)
  if ((msg.type === 'assistant' || msg.type === 'stream_event') && !state.noticeTurn) state.contentSinceSend = true
  ctx.mark?.('first-message')
  readSteers(ctx, state, msg)
  switch (msg.type) {
    case 'system':
      // The CLI boots lazily on the first send, so init arrives mid-turn —
      // record the native id but leave the running status alone.
      if (msg.subtype === 'init') {
        ctx.setNativeId(msg.session_id)
        ctx.mark?.('init')
        // What each of his own servers said of itself, by name, for the Servers page's one line (openServers.ts).
        noteOwnServers('claude', (msg as { mcp_servers?: unknown }).mcp_servers)
        if (state.mcpStartedAt !== undefined) {
          ctx.mcpTiming?.({ ms: performance.now() - state.mcpStartedAt, source: 'claude-init' })
          state.mcpStartedAt = undefined
        }
        state.initialized = true
        // The CLI is up; the request is out at the provider until message_start.
        if (state.phase !== 'retrying') setPhase(ctx, state, phaseAfterInit(state))
      } else if ((msg as { subtype: string }).subtype === 'api_retry') {
        // The CLI retries a refused request itself (a 429, a 5xx, a
        // timeout): the strip says so instead of "Thinking" for a minute.
        const r = msg as unknown as { attempt: number; max_retries?: number; retry_delay_ms: number; error_status?: number | null; error?: string }
        setPhase(ctx, state, 'retrying', {
          retry: { attempt: r.attempt, delayMs: r.retry_delay_ms, reason: r.error_status != null ? `HTTP ${r.error_status}` : 'no response' }
        })
      }
      // Compaction lifecycle: status 'compacting' opens the distinct UI
      // (once: the CLI repeats it every 30 s while it compacts), the
      // boundary closes it with the numbers, a failed result closes it
      // with the error, and the turn's result closes one that got neither.
      else if (msg.subtype === 'status') {
        if (msg.status === 'compacting') {
          if (!state.compacting) {
            state.compacting = true
            emit({ type: 'compaction', phase: 'start' })
          }
        } else if (msg.compact_result === 'failed') {
          state.compacting = false
          emit({ type: 'compaction', phase: 'failed', error: msg.compact_error })
        }
      } else if (msg.subtype === 'compact_boundary') {
        state.compactRecoveryTried = false
        state.compacting = false
        const overflow = state.recovery === 'compacting'
        if (overflow) state.recovery = 'compacted'
        emit({
          type: 'compaction',
          phase: 'done',
          trigger: msg.compact_metadata.trigger,
          ...(overflow ? { overflow: true } : {}),
          preTokens: msg.compact_metadata.pre_tokens,
          postTokens: msg.compact_metadata.post_tokens,
          durationMs: msg.compact_metadata.duration_ms
        })
        // The squeeze is the one context change with no API usage report —
        // drop the meter at the boundary instead of waiting for the next reply.
        const post = msg.compact_metadata.post_tokens
        if (post !== undefined && post > 0) {
          state.contextTokens = post
          emit({
            type: 'context',
            tokens: post,
            window: claudeWindow(ctx.session)
          })
        }
      } else if (msg.subtype === 'background_tasks_changed') {
        // The level signal: the whole live set, ambient housekeeping
        // excluded. Names are remembered so a later notification can be
        // labelled after the level dropped its task. Not the only source:
        // the Stop hook re-reads the set at every turn end (see
        // stopHookFor) and the edges below retire tasks one by one.
        const before = liveKey(state)
        for (const t of msg.tasks) if (t.ambient) state.ambient.add(t.task_id)
        replaceTasks(
          state,
          msg.tasks.map((t) => ({ id: t.task_id, description: t.description, type: t.task_type }))
        )
        liveSetChanged(ctx, state, before)
      } else if (msg.subtype === 'task_started') {
        if (msg.ambient) state.ambient.add(msg.task_id)
        else {
          if (msg.is_backgrounded === false && !(msg.tool_use_id && state.moved.has(msg.tool_use_id))) state.foreground.add(msg.task_id)
          if (msg.is_backgrounded === false && msg.tool_use_id) {
            state.awaited.set(msg.tool_use_id, null)
            if (state.awaited.size > 64) state.awaited.delete(state.awaited.keys().next().value as string)
          }
          // Its clock starts here, for how long it ran; the level keeps it when it lists the task later.
          if (!state.since.has(msg.task_id)) state.since.set(msg.task_id, Date.now())
          // The call's task: its output file is `…/tasks/<task id>.output` from its first line, foreground or not (runWatch.ts).
          if (msg.tool_use_id) ctx.observeRun?.({ callId: msg.tool_use_id, taskId: msg.task_id })
          const before = liveKey(state)
          const info = learn(state, {
            id: msg.task_id,
            description: msg.description,
            type: msg.task_type,
            callId: msg.tool_use_id
          })
          // The level usually precedes this edge: carry the call id onto the live row.
          if (state.tasks.has(msg.task_id)) {
            state.tasks.set(msg.task_id, info)
            liveSetChanged(ctx, state, before)
          }
        }
      } else if (msg.subtype === 'task_notification') {
        // Ahead of the pending send's own content: the CLI answers the
        // notice first, and the result that follows is the notice turn's
        // (NOTICE_RESULT_GRACE_MS). A notification mid-turn, with the send's
        // content already seen, changes nothing.
        if (state.pendingSend && !state.contentSinceSend) state.noticeTurn = true
        // One settled task — the transcript's record of why the thread
        // woke. The wake turn itself shows what the model made of it. A
        // command the open turn still waits on is no such task: it ended as
        // its call did, and the call's own row says what ran and for how long.
        const ownCall = state.known.get(msg.task_id)?.callId
        const returned = ownCall === undefined ? undefined : state.awaited.get(ownCall)
        // Its call still waits, or returned a moment ago with a plain result: the command ended under the turn, said
        // in either order. A call that was moved to the background is not here any more: the Bash tool's receipt or
        // the CLI's own word took it out, so a move the host only asked for, and the harness refused, changes nothing.
        const inTurn = returned !== undefined && (returned === null || Date.now() - returned < RETURN_GRACE_MS)
        if (ownCall !== undefined) state.awaited.delete(ownCall)
        if (!msg.ambient && !state.ambient.has(msg.task_id) && !inTurn) {
          const since = state.since.get(msg.task_id)
          emit({
            type: 'background-task',
            taskId: msg.task_id,
            description: state.known.get(msg.task_id)?.description ?? 'background task',
            status: msg.status,
            ...(since !== undefined ? { ranMs: Math.max(0, Date.now() - since) } : {})
          })
        }
        retireTask(ctx, state, msg.task_id)
      } else if (msg.subtype === 'task_updated') {
        const st = msg.patch.status
        if (st === 'completed' || st === 'failed' || st === 'killed') retireTask(ctx, state, msg.task_id, false)
        // The CLI says it moved the task to the background (the Bash tool's time limit): the turn waits on it no
        // longer, and it runs on as a background task does, listed from now with its start and its call.
        if (msg.patch.is_backgrounded === true) {
          const info = state.known.get(msg.task_id)
          if (info?.callId !== undefined) state.awaited.delete(info.callId)
          const ended = st === 'completed' || st === 'failed' || st === 'killed'
          if (state.foreground.delete(msg.task_id) && info && !ended && !state.ambient.has(msg.task_id) && !state.tasks.has(msg.task_id)) {
            const before = liveKey(state)
            state.tasks.set(msg.task_id, info)
            liveSetChanged(ctx, state, before)
          }
        }
      }
      // task_progress: chatter.
      break
    case 'stream_event': {
      const ev = msg.event
      const lane = msg.parent_tool_use_id ?? ''
      const parentCallId = msg.parent_tool_use_id ?? undefined
      if (ev.type === 'message_start') {
        state.currentMsgId.set(lane, ev.message.id)
        state.openProse.set(lane, [])
        if (!lane) {
          liveContext(ev.message.usage)
          // The model took the request: the provider's wait is over, the
          // model's own time starts (the span's `model`, with the cache).
          ctx.mark?.('model', cacheNote(ev.message.usage))
          if (state.phase === 'waiting-provider') setPhase(ctx, state, null)
        }
      } else if (ev.type === 'content_block_start') {
        if (ev.content_block.type === 'text' || ev.content_block.type === 'thinking')
          state.openProse.get(lane)?.push({ type: ev.content_block.type, index: ev.index })
        if (ev.content_block.type === 'tool_use') {
          ctx.mark?.('first-content')
          if (state.phase) setPhase(ctx, state, null)
          // Early visibility: the chip appears while input is still streaming.
          emit({
            type: 'tool-call',
            callId: ev.content_block.id,
            name: ev.content_block.name,
            input: undefined,
            parentCallId,
            display: toolDisplay(ev.content_block.name, undefined)
          })
          state.toolInput.set(`${lane}:${ev.index}`, {
            callId: ev.content_block.id,
            name: ev.content_block.name,
            json: '',
            lastEmit: 0
          })
        }
      } else if (ev.type === 'content_block_stop') {
        // The input is complete here — forward it without waiting for the
        // assistant message (that only lands when the whole turn's message
        // finishes, which can be long after this tool's input is done).
        const key = `${lane}:${ev.index}`
        const t = state.toolInput.get(key)
        if (t) {
          state.toolInput.delete(key)
          try {
            const input = JSON.parse(t.json.trim() || '{}')
            const call: AgentEvent = {
              type: 'tool-call',
              callId: t.callId,
              name: t.name,
              input,
              parentCallId,
              display: toolDisplay(t.name, input)
            }
            emit(call)
            state.sentCalls.set(t.callId, JSON.stringify(call))
          } catch {
            // Unparseable — the final assistant message will deliver it.
          }
        }
      } else if (ev.type === 'content_block_delta') {
        const msgId = state.currentMsgId.get(lane)
        const blockIndex = ev.index
        if (ev.delta.type === 'text_delta') {
          ctx.mark?.('first-content')
          if (state.phase) setPhase(ctx, state, null)
          emit({
            type: 'assistant-text',
            text: ev.delta.text,
            delta: true,
            msgId,
            blockIndex,
            parentCallId
          })
        } else if (ev.delta.type === 'thinking_delta') {
          ctx.mark?.('first-content')
          if (state.phase) setPhase(ctx, state, null)
          emit({
            type: 'thinking',
            text: ev.delta.thinking,
            delta: true,
            msgId,
            blockIndex,
            parentCallId
          })
        } else if (ev.delta.type === 'input_json_delta') {
          // Live tool input: re-parse the partial JSON as it grows so the
          // UI can show the file being edited and count changes in flight.
          // NOTE: in streaming-input mode the CLI delivers most of these in
          // a burst just before the block completes (verified 2.1.232; the
          // one-shot -p mode streams them live) — so today this mostly buys
          // an early file name + a running count just ahead of completion,
          // and it springs fully live if the CLI ever stops buffering.
          const t = state.toolInput.get(`${lane}:${blockIndex}`)
          if (t) {
            t.json += ev.delta.partial_json
            const now = Date.now()
            if (now - t.lastEmit >= PARTIAL_INPUT_EVERY_MS) {
              const parsed = parsePartialJson(t.json)
              if (parsed !== undefined) {
                t.lastEmit = now
                emit({
                  type: 'tool-call',
                  callId: t.callId,
                  name: t.name,
                  input: parsed,
                  partial: true,
                  parentCallId,
                  display: toolDisplay(t.name, parsed)
                })
              }
            }
          }
        }
      }
      break
    }
    case 'assistant': {
      ctx.mark?.('first-content')
      if (state.phase) setPhase(ctx, state, null)
      // Synthetic messages are the CLI dressing an API refusal up as
      // assistant text. Report them as the errors they are — rendering
      // "Prompt is too long" as if the model said it confused everyone.
      if (msg.message.model === '<synthetic>') {
        const text = msg.message.content
          .map((b) => (b.type === 'text' ? b.text : ''))
          .join(' ')
          .trim()
        if (/prompt is too long/i.test(text)) {
          // The first refusal is the host's to recover from (overflowRecovery);
          // a refusal of the resend, or after a compaction that did not
          // land, is the turn's failure.
          if (state.resent || state.compactRecoveryTried) emit({ type: 'error', message: CONTEXT_OVERFLOW_MESSAGE })
          else state.overflowed = true
        } else if (text) {
          emit({ type: 'error', message: text, ...limitField('claude', text) })
        }
        break
      }
      const parentCallId = msg.parent_tool_use_id ?? undefined
      if (!parentCallId) liveContext(msg.message.usage)
      const msgId = msg.message.id
      const lane = parentCallId ?? ''
      // The CLI sends a message one block at a time, each alone in `content`, so its place there is always 0. The
      // folds match a whole row to its streamed pieces by number: it takes the number its block streamed under.
      const open = state.currentMsgId.get(lane) === msgId ? (state.openProse.get(lane) ?? []) : []
      msg.message.content.forEach((block, at) => {
        const streamed = open.findIndex((b) => b.type === block.type)
        const blockIndex = streamed < 0 ? at : open.splice(streamed, 1)[0].index
        if (block.type === 'text') {
          emit({
            type: 'assistant-text',
            text: block.text,
            delta: false,
            msgId,
            blockIndex,
            parentCallId
          })
        } else if (block.type === 'thinking') {
          emit({
            type: 'thinking',
            text: block.thinking,
            delta: false,
            msgId,
            blockIndex,
            parentCallId
          })
        } else if (block.type === 'tool_use') {
          const call: AgentEvent = {
            type: 'tool-call',
            callId: block.id,
            name: block.name,
            input: block.input,
            parentCallId,
            display: toolDisplay(block.name, block.input)
          }
          // The CLI sends this message a few ms before the stream's own stop of the block, and what it says is what
          // runs (a Bash without its leading cd): close the block, so the stop sends no second copy. Where the stop
          // came first, only a copy that differs is sent.
          for (const [key, t] of state.toolInput) if (t.callId === block.id) state.toolInput.delete(key)
          if (state.sentCalls.get(block.id) !== JSON.stringify(call)) emit(call)
          state.sentCalls.delete(block.id)
          // A tool input naming a live task (TaskOutput, TaskStop, a Read
          // of tasks/<id>.output) is the model still using it.
          if (state.tasks.size > 0) {
            const json = JSON.stringify(block.input)
            for (const id of state.tasks.keys()) if (json.includes(id)) state.touched.add(id)
          }
        }
      })
      // A top-lane assistant message with no tool calls is the turn's last
      // word — nothing follows but the result. Start the overdue clock.
      if (!parentCallId && !msg.message.content.some((b) => b.type === 'tool_use')) {
        state.armedAt = Date.now()
      }
      break
    }
    case 'user': {
      // Carries tool results the harness fed back to the model.
      const parentCallId = msg.parent_tool_use_id ?? undefined
      if (Array.isArray(msg.message.content)) {
        for (const block of msg.message.content) {
          if (typeof block === 'object' && block.type === 'tool_result') {
            const text =
              typeof block.content === 'string'
                ? block.content
                : (block.content ?? [])
                    .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`))
                    .join('\n')
            // The call returned. With the Bash tool's receipt its command runs on in the background, and the turn
            // waits on it no longer; else a task of its that settles within a moment ended with it.
            if (state.awaited.has(block.tool_use_id)) {
              if (detached(text)) state.awaited.delete(block.tool_use_id)
              else state.awaited.set(block.tool_use_id, Date.now())
            }
            emit({
              type: 'tool-result',
              callId: block.tool_use_id,
              output: text,
              isError: block.is_error ?? false,
              parentCallId
            })
          }
        }
      }
      break
    }
    case 'result':
      state.toolInput.clear()
      state.sentCalls.clear()
      state.compacting = false
      // A steer the turn ended without reading runs as the next turn.
      for (const steer of state.steers.values()) steer.afterResult = true
      // The notice turn's result: the pending send's turn is still to come,
      // so the row stays running and the clock untouched; held in case
      // nothing follows.
      if (state.noticeTurn) {
        state.noticeTurn = false
        holdNoticeResult(ctx, state, msg)
        break
      }
      state.pendingSend = false
      state.working = false
      returnWhispers(ctx, state)
      if (msg.subtype === 'success') {
        emit({
          type: 'turn-complete',
          costUsd: msg.total_cost_usd,
          inputTokens: msg.usage.input_tokens,
          outputTokens: msg.usage.output_tokens
        })
      } else {
        // Includes interrupts and the CLI's own limits: the session stays
        // usable, so this is an error event but an idle status. The CLI's
        // first error line rides along, so the host's verdict can name the
        // cause (failureKind.ts: a death keeps its own kind, a stop is
        // stamped by the registry and never classified).
        const line = msg.errors?.find((e) => e.trim())?.split('\n')[0]?.trim()
        emit({ type: 'error', message: line ? `turn ended: ${msg.subtype}: ${line}` : `turn ended: ${msg.subtype}` })
      }
      settleTurn(ctx, state)
      checkForgottenTasks(ctx, state)
      break
  }
}

/**
 * Goal observation — tails the CLI's session transcript JSONL.
 *
 * The CLI never forwards its active_goal state over the SDK stream in
 * normal mode (emission is gated on CLAUDE_CODE_REMOTE, which changes far
 * too much else to be usable). What it does do — and itself relies on for
 * resume — is record every goal transition as an `attachment` entry of
 * type `goal_status` in ~/.claude/projects/<cwd-slug>/<sessionId>.jsonl.
 * Shapes verified live (scripts/probe-goal-claude.ts):
 *   set      {met:false, sentinel:true, condition}
 *   check    {met:false, condition, reason}         — mid-turn, hook not passed
 *   met      {met:true,  condition, reason, iterations, durationMs, tokens}
 *   cleared  {met:true,  sentinel:true, condition}
 *   failed   {met:false, failed:true, condition, reason, ...} — judged
 *            impossible; the CLI removes the goal
 * Polled every 2 s (GOAL_POLL_MS) with a byte offset so each entry is read
 * once, through fs.promises, one look at a time, and skipped while the
 * loop is busy: the next look reads what this one would have.
 */
export interface GoalWatch {
  /** (Re)attach to the transcript once the native session id is known. */
  arm: (sessionId: string) => void
  close: () => void
}

/** The CLI's answer to a resume id its transcript store does not hold: the
 *  thread's history moved here from another machine (the Mac → box move
 *  carried the database, not ~/.claude/projects), or the store was purged.
 *  It arrives as the error result's `errors` text and again as the SDK's
 *  thrown "Claude Code returned an error result: …" when the process exits. */
export const LOST_NATIVE_SESSION = /No conversation found with session ID/i

/** The error row of a turn the window could not hold even after the host
 *  compacted (failureKind.ts reads it as `context_overflow`). */
export const CONTEXT_OVERFLOW_MESSAGE = 'Prompt is too long: the conversation outgrew its context window'
/** The overflow recovery's word when the cut turn was a board order: compacted, and the order not sent again. */
export const ORDER_NOT_RESENT_MESSAGE = 'The conversation was compacted to make room, and the board order was not sent again'

/**
 * The host's recovery when the API refuses a request as too long and the
 * CLI's own compact-and-retry did not save the turn (a single huge tool
 * result, a paste, an image-heavy turn, a compaction that failed). Read after
 * each message: once the refused turn settles, compact in place (without it
 * the CLI's context estimate stays poisoned by the zero-usage synthetic
 * message and the thread is bricked); once that compaction lands and its turn
 * ends, send the refused turn once more. A compaction that ended without
 * landing fails the turn, as does a refusal of the resend (the synthetic
 * message's own check), so a turn compacts and goes again once, never more.
 */
export function overflowRecovery(
  state: StreamState,
  msg: SDKMessage
): { kind: 'compact' } | { kind: 'resend'; turn: NonNullable<StreamState['lastTurn']> } | { kind: 'interrupted' } | { kind: 'fail' } | null {
  if (state.overflowed && !state.working) {
    state.overflowed = false
    if (state.compactRecoveryTried) return null
    state.compactRecoveryTried = true
    state.recovery = 'compacting'
    return { kind: 'compact' }
  }
  if (msg.type !== 'result' || state.working || !state.recovery) return null
  const landed = state.recovery === 'compacted'
  state.recovery = null
  if (!landed) return { kind: 'fail' }
  if (!state.lastTurn) return null
  // A board order is handed to the harness at most once: the compaction made room, and the turn it cut is surfaced.
  if (state.lastTurn.order) return { kind: 'interrupted' }
  state.resent = true
  return { kind: 'resend', turn: state.lastTurn }
}

/** How much transcript tail to scan when attaching to a resumed session. */
const GOAL_TAIL_BYTES = 256 * 1024
/** How often a live thread's transcript is looked at. */
export const GOAL_POLL_MS = 2_000
/** A loop this busy (the last second's mean delay) skips a look. */
export const GOAL_SKIP_LAG_MS = 50

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

export function goalWatcher(
  ctx: Pick<DriverCtx, 'emit' | 'session'>,
  opts: { root?: string; everyMs?: number } = {}
): GoalWatch {
  const { emit } = ctx
  // A resumed session's history is already folded into SessionMeta — seed
  // from it and only surface entries written after this driver started
  // (fresh sessions read from byte 0 to catch the first set sentinel).
  const resumedId = ctx.session.nativeId
  const armedAt = Date.now()
  let active: string | null = ctx.session.goal?.condition ?? null
  let iterations = ctx.session.goal?.iterations ?? 0
  let watching: string | null = null
  let file: string | null = null
  let offset = 0
  let partial = ''
  let timer: NodeJS.Timeout | null = null
  /** The session id `file` belongs to, and whether a look is in flight. */
  let attachedTo: string | null = null
  let looking = false
  let closed = false

  const translate = (a: {
    met?: boolean
    sentinel?: boolean
    failed?: boolean
    condition?: string
    reason?: string
    iterations?: number
  }): void => {
    const condition = typeof a.condition === 'string' ? a.condition : (active ?? '')
    if (a.sentinel) {
      if (a.met) {
        // `/goal clear` — the hook was removed without the condition passing.
        emit({ type: 'goal', phase: 'cleared', condition })
        active = null
      } else {
        emit({ type: 'goal', phase: active ? 'updated' : 'set', condition })
        active = condition
      }
      iterations = 0
    } else if (a.met) {
      emit({
        type: 'goal',
        phase: 'met',
        condition,
        iterations: a.iterations ?? iterations,
        reason: a.reason
      })
      active = null
      iterations = 0
    } else if (a.failed) {
      emit({
        type: 'goal',
        phase: 'cleared',
        condition,
        iterations: a.iterations ?? iterations,
        reason: a.reason
      })
      active = null
      iterations = 0
    } else {
      // A check that didn't pass — the turn continues. These entries carry
      // no running count, so it's kept here.
      iterations += 1
      emit({ type: 'goal', phase: 'updated', condition, iterations, reason: a.reason })
    }
  }

  const drain = async (): Promise<void> => {
    if (!file) return
    let chunk: string
    let size: number
    try {
      size = (await stat(file)).size
      if (size <= offset) return
      const handle = await open(file, 'r')
      try {
        const buf = Buffer.alloc(size - offset)
        const { bytesRead } = await handle.read(buf, 0, buf.length, offset)
        chunk = buf.toString('utf8', 0, bytesRead)
        size = offset + bytesRead
      } finally {
        await handle.close()
      }
    } catch {
      return
    }
    // Closed while the read was out: the thread's harness is gone.
    if (closed) return
    offset = size
    partial += chunk
    const lines = partial.split('\n')
    partial = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.includes('"goal_status"')) continue
      try {
        const entry = JSON.parse(line) as {
          type?: string
          timestamp?: string
          attachment?: {
            type?: string
            met?: boolean
            sentinel?: boolean
            failed?: boolean
            condition?: string
            reason?: string
            iterations?: number
          }
        }
        if (entry.type !== 'attachment' || entry.attachment?.type !== 'goal_status') continue
        // On resume, tail-scanned history predates this driver — the fold
        // already carries it; re-emitting would duplicate rows.
        if (resumedId && entry.timestamp && Date.parse(entry.timestamp) < armedAt) continue
        translate(entry.attachment)
      } catch {
        // torn write or the tail-scan's partial first line — skip
      }
    }
  }

  const locate = async (sessionId: string): Promise<string | null> => {
    const root = opts.root ?? join(homedir(), '.claude', 'projects')
    // The CLI's project-dir slug rule, read out of the 2.1.233 binary.
    const slug = ctx.session.cwd.replace(/[^a-zA-Z0-9-_]/g, '-')
    const direct = join(root, slug, `${sessionId}.jsonl`)
    if (await exists(direct)) return direct
    // Survive slug-rule drift: the session id is globally unique.
    try {
      for (const name of await readdir(root)) {
        const p = join(root, name, `${sessionId}.jsonl`)
        if (await exists(p)) return p
      }
    } catch {
      // projects dir missing — nothing to tail yet
    }
    return null
  }

  const attach = async (): Promise<void> => {
    const id = watching
    if (!id) return
    const found = await locate(id)
    if (!found || watching !== id) return
    let start = 0
    if (id === resumedId) {
      // Skip deep history but keep the recent tail in view — a goal set in
      // the moments between resume and attach still lands (the timestamp
      // filter in drain() drops anything older than this driver).
      try {
        start = Math.max(0, (await stat(found)).size - GOAL_TAIL_BYTES)
      } catch {
        start = 0
      }
    }
    if (watching !== id) return
    file = found
    attachedTo = id
    partial = ''
    offset = start
  }

  const look = async (): Promise<void> => {
    if (!watching) return
    if (attachedTo !== watching) await attach()
    if (attachedTo === watching) await drain()
  }

  /** One look at a time, none while the loop is busy. */
  const tick = (): void => {
    if (looking || currentLag().meanMs >= GOAL_SKIP_LAG_MS) return
    looking = true
    void look().finally(() => {
      looking = false
    })
  }

  return {
    arm(sessionId: string): void {
      if (watching === sessionId) return
      watching = sessionId
      tick()
      timer ??= setInterval(tick, opts.everyMs ?? GOAL_POLL_MS)
    },
    close(): void {
      closed = true
      if (timer) clearInterval(timer)
      timer = null
    }
  }
}

const PERMISSION_MODE: Record<PermissionPolicy, PermissionMode> = {
  safe: 'default',
  edits: 'acceptEdits',
  auto: 'bypassPermissions'
}

/** Unanswered approvals deny themselves after this long. */
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000
/** The CLI's tries on a sign-in that is refused end after 10 s: by then its word is there. */
const REFUSAL_TAKES_MS = 12_000

/** Web tools the session may use without a prompt. Under Auto-edits the
 *  web is read-only research, so it runs free like an edit (a child's
 *  unanswered prompt otherwise denies itself and stalls the research);
 *  Safe keeps asking, Full access never asked. */
export function permittedWebTools(permission: PermissionPolicy): string[] {
  return permission === 'edits' ? ['WebSearch', 'WebFetch'] : []
}

export const claudeDriver: HarnessDriver = {
  id: 'claude',

  async start(ctx: DriverCtx): Promise<DriverHandle> {
    const { session, emit } = ctx
    const input = new InputQueue()
    const state = newStreamState()
    state.sendCheck = (text) => {
      if (!dead && !disposed) input.push(text)
    }
    const pendingApprovals = new Map<string, (allow: boolean, auto?: boolean, reason?: string) => void>()
    const pendingQuestions = new Map<string, (answers: string[][] | null) => void>()

    // AskUserQuestion is a question, not a permission — it must reach the
    // user in EVERY permission mode. canUseTool is skipped entirely under
    // bypassPermissions, so this rides a PreToolUse hook instead (hooks
    // always fire) and hands the answers back via updatedInput.answers
    // (question text → chosen label; multi-select comma-joined), the shape
    // the harness's own permission component uses.
    const askUserQuestionHook = async (
      hookInput: unknown,
      toolUseID: string | undefined,
      { signal }: { signal: AbortSignal }
    ): Promise<HookJSONOutput> => {
      const toolInput = (hookInput as { tool_input?: unknown }).tool_input as {
        questions?: {
          question?: string
          header?: string
          multiSelect?: boolean
          options?: { label?: string; description?: string }[]
        }[]
      } | null
      const questions = (toolInput?.questions ?? []).flatMap((q) =>
        q.question
          ? [
              {
                question: q.question,
                header: q.header,
                multiSelect: q.multiSelect === true,
                allowFreeform: true,
                options: (q.options ?? []).flatMap((o) =>
                  o.label ? [{ label: o.label, description: o.description }] : []
                )
              }
            ]
          : []
      )
      if (questions.length === 0) return { continue: true }

      const requestId = `q-${toolUseID ?? Math.random().toString(36).slice(2)}`
      emit({ type: 'question-request', requestId, questions, callId: toolUseID })
      emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
      const answers = await new Promise<string[][] | null>((resolve) => {
        const finish = (a: string[][] | null): void => {
          if (pendingQuestions.delete(requestId)) resolve(a)
        }
        pendingQuestions.set(requestId, finish)
        signal.addEventListener('abort', () => finish(null), { once: true })
      })
      emit({ type: 'question-resolved', requestId, answers })
      emit({ type: 'status', status: 'running' })

      if (!answers) {
        return {
          continue: true,
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason:
              'The user dismissed the question — continue with your best judgment.'
          }
        }
      }
      const answersMap: Record<string, string> = {}
      questions.forEach((q, i) => {
        const chosen = answers[i] ?? []
        if (chosen.length) answersMap[q.question] = chosen.join(', ')
      })
      return {
        continue: true,
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          updatedInput: { ...(toolInput ?? {}), answers: answersMap }
        }
      }
    }

    // Every Bash call of a thread in full access runs marked for the host's
    // process guard (processGuard.ts): the thread and the call exported into
    // the call's shell, so the host can end its processes when the call
    // ends, sweep its orphans and cap its memory. A PreToolUse hook with
    // updatedInput and no decision: the permission flow runs on the marked
    // command as it would have on the plain one. A prompting thread's rules
    // match the command as written, so it carries no call mark.
    const guardHook = async (hookInput: unknown, toolUseID: string | undefined): Promise<HookJSONOutput> => {
      const input = (hookInput as { tool_input?: unknown }).tool_input
      if (!toolUseID || !input || typeof input !== 'object') return { continue: true }
      const command = (input as { command?: unknown }).command
      if (typeof command !== 'string' || !command) return { continue: true }
      // A whole-disk find by name is answered from the host's index (findIndex.ts), but in a fence it stays a plain find.
      const prelude = isFenced(session.id) || isReviewSeat(session.id) ? '' : findPrelude(command)
      return {
        continue: true,
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          updatedInput: { ...(input as Record<string, unknown>), command: wrapBashCommand(prelude + command, toolUseID, session.id) }
        }
      }
    }
    /** A Bash call's input as the model wrote it: the approval card never shows the guard's marks. */
    const shownInput = (toolName: string, input: unknown): unknown => {
      if (toolName !== 'Bash' || !input || typeof input !== 'object') return input
      const o = input as Record<string, unknown>
      return typeof o.command === 'string' ? { ...o, command: unwrapBashCommand(o.command) } : input
    }

    // The undo baseline is taken off the send path (sessions.ts
    // armBaseline), so the first tool that can write waits for it here:
    // the snapshot must never freeze the agent's own edit as "before". A
    // PreToolUse hook, not canUseTool, because hooks fire in every
    // permission mode. Resolves at once when nothing is in flight. The CLI
    // runs the tool only once this has answered, so the host's look at the
    // file it names comes before its write.
    const baselineHook = async (hookInput: unknown): Promise<HookJSONOutput> => {
      await ctx.awaitBaseline?.().catch(() => undefined)
      const { tool_name: tool, tool_input: input } = (hookInput ?? {}) as { tool_name?: string; tool_input?: unknown }
      const path = writtenPath(tool ?? '', input)
      try {
        if (path) await ctx.beforeWrite?.(path)
      } catch {
        // The tool runs all the same: the look only tells Undo whose file it is.
      }
      return { continue: true }
    }

    // A shell call that opened a dev server: the host forwards it to the Mac
    // and the result's tail names the Mac's URL (threadPorts.ts, portTail.ts). A test run's says what it does not prove.
    const bashTailHook = async (hookInput: unknown): Promise<HookJSONOutput> => {
      const i = hookInput as { tool_use_id?: string; cwd?: string; tool_input?: { command?: unknown }; tool_response?: unknown }
      const r = i.tool_response
      const output = typeof r === 'string' ? r : r && typeof r === 'object' ? [(r as { stdout?: unknown }).stdout, (r as { stderr?: unknown }).stderr].filter((x) => typeof x === 'string').join('\n') : ''
      const port = ctx.toolResultTail && i.tool_use_id ? await ctx.toolResultTail(i.tool_use_id, output).catch(() => null) : null
      noteChange('Bash', i.tool_input, state.testNotes)
      const lines = [port, await testRunNote(String(i.tool_input?.command ?? ''), output, i.cwd ?? session.cwd, state.testNotes, state.currentMsgId.get(''))].filter((l): l is string => !!l)
      return lines.length ? { continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: lines.join('\n') } } : { continue: true }
    }

    // A review or landing sent beside a test run whose line nobody has read yet waits for the next message (testRunNote.ts).
    const unreadNoteHook = async (): Promise<HookJSONOutput> =>
      unreadNote(state.testNotes, state.currentMsgId.get('')) ? { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: HELD } } : { continue: true }

    // Approval flow (docs/PLAN.md M4): the harness asks, we emit an
    // approval-request event, the user answers through session.approve.
    const canUseTool: CanUseTool = (toolName, toolInput, opts) => {
      // Questions are handled by the PreToolUse hook above; if the
      // permission system still asks, wave it through — never render a
      // question as an Allow/Deny card.
      if (toolName === 'AskUserQuestion') return Promise.resolve({ behavior: 'allow' })
      const { requestId } = opts
      emit({
        type: 'approval-request',
        requestId,
        toolName,
        input: shownInput(toolName, toolInput),
        title: opts.title,
        callId: opts.toolUseID
      })
      emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
      return new Promise((resolve) => {
        const finish = (allow: boolean, auto = false, reason?: string): void => {
          if (!pendingApprovals.delete(requestId)) return
          clearTimeout(timer)
          emit({ type: 'approval-resolved', requestId, allow, auto })
          emit({ type: 'status', status: 'running' })
          resolve(
            allow ? { behavior: 'allow' } : { behavior: 'deny', message: reason ?? 'Denied in temp-code' }
          )
        }
        const timer = setTimeout(() => finish(false, true), APPROVAL_TIMEOUT_MS)
        pendingApprovals.set(requestId, finish)
        opts.signal.addEventListener('abort', () => finish(false, true), { once: true })
      })
    }

    // Lets the watchdog put a wedged CLI down for real — closing the input
    // iterable alone won't end a process that stopped listening.
    const abort = new AbortController()

    // Goal state lives in the CLI's transcript file, not the SDK stream —
    // arm the tail as soon as init reveals the session id.
    const goalWatch = goalWatcher(ctx)
    const watchedCtx: DriverCtx = {
      ...ctx,
      setNativeId: (id) => {
        ctx.setNativeId(id)
        goalWatch.arm(id)
      }
    }

    // The SDK's bundled CLI is pinned at build time, and the API rejects
    // CLIs too old for newly launched models. When a standalone `claude`
    // install is newer, spawn that one instead (Settings → provider row
    // updates it in place); the bundled CLI stays the fallback.
    // The SDK loads at the first Claude start, not at boot (claudeSdk.ts): its servers below build from it sync.
    const [claudeCli, sdk] = await Promise.all([resolveClaude(), loadClaudeSdk()])
    // Provider traffic goes through Aliax's shim or our own gateway, which
    // swap in this thread's account's token and read the limit headers.
    const { url: endpoint } = await routedEndpointFor('claude', { thread: session.id, route: ctx.route ?? null, model: session.model })
    // The skills store's owned config dir for this thread's scope: the CLI reads the store, and only the store.
    // What a pillar denies this thread (narrowing.ts): any at all and it is a narrowed thread, which keeps the bare fence.
    const narrowed = session.scope === 'work' ? harnessDeniedOf(session.id) : []
    // A job's thread: inside the fence and not narrowed, a reviewer, a review seat, a model-test attempt or the sister.
    // It has his listed settings (skills/claudeRoots.ts, the job root), Claude's own timers and, in a repo at full
    // access, the repo's own tier (`jobThreadTier`). Not in a job with its own rules (Purdue) until he opens its fence.
    const jobThread = fencedSession(session) && !ownRulesAtStart(session) && !narrowed.length && session.agentType !== 'reviewer' && !isFenced(session.id) && !isReviewSeat(session.id) && !sisterHooks.current?.masterOf(session.id)
    const skillRoot = claudeSkillRootFor(session, jobThread ? 'job' : 'work')
    // The generation the CLI last loaded: its spawn's (a warm process's spawn when adopted), then each reload's.
    let skillsGeneration: string | null = null

    const writeRoots = researchWriteRoots(session)
    const webTools = permittedWebTools(session.permission)
    // A master thread (docs/master-threads.md "The master edits until a
    // thread is live") keeps its editing tools until its batch has a live
    // thread. The tool set is fixed at spawn and a chat becomes a master
    // mid-turn, so the rule is asked at each editing call (a PreToolUse
    // hook: hooks fire in every permission mode), never read here.
    const masterEditHook = async (): Promise<HookJSONOutput> => {
      const why = masterEditRefusal(session)
      if (!why) return { continue: true }
      return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }
    }
    // His instruction and settings files in a folder this thread shares with his others, with no branch between (plainFolder.ts).
    const folderConfigHook = async (hookInput: unknown): Promise<HookJSONOutput> => {
      const input = (hookInput as { tool_input?: Record<string, unknown> }).tool_input
      const file = input?.file_path ?? input?.notebook_path
      const why = typeof file === 'string' ? configEditRefusal(session.id, [file]) : null
      if (!why) return { continue: true }
      return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }
    }
    // COMPUTER_MECHANICS for a thread with no typed prompt; a typed one reads it through mechanicsFor
    const computer = computerMechanicsFor(session)
    // A sister's row reads as a chat he opened: her compaction point is a master's.
    const origin = { ...session, sister: !!sisterHooks.current?.masterOf(session.id) }
    const options: Options = {
      abortController: abort,
      ...(claudeExecutable(claudeCli) ? { pathToClaudeCodeExecutable: claudeExecutable(claudeCli) } : {}),
      // CLI ≥ 2.1.25x hides TodoWrite/TaskCreate/TaskUpdate on Opus ≥ 4.8,
      // Sonnet ≥ 5 and Fable ≥ 5 (a growthbook-gated experiment, off by
      // default). The task board, tab tallies and the orchestrator's
      // supervision all fold those tool calls, so a thread without them is
      // invisible — the CLI's own env override switches them back on.
      // The guard's instance mark rides the harness's environment too, so every descendant is this instance's (processGuard.ts).
      // Tool search on for every thread: the CLI turns it off for a base URL that is not Anthropic's,
      // which ours never is, and add-on tools are deferred behind it (addons/exposure.ts).
      // Its own updater off: the version moves only on his press (agentApps.ts).
      env: {
        // A model-test attempt starts with no git, GitHub or other credential of the host's (modelTests/fence.ts).
        ...harnessEnvFor(session.id, claudeShellEnv(withoutHostKeys(process.env))),
        ...threadCaps('claude'),
        ...updatersOffEnv(),
        CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
        ENABLE_TOOL_SEARCH: 'true',
        // The first request waits 3 s at most for MCP servers; a later one's tools come when it connects. Ours run in-process and are waited for in full (provider-traffic.md).
        CLAUDE_CODE_MCP_STARTUP_WAIT_MS: '3000',
        ...guardInstanceEnv(),
        // Whose its processes are, for the book alone (bashMarks.ts OWNER_MARK): a job that outlives its shell stays this thread's.
        [OWNER_MARK]: session.id,
        ...(endpoint ? { ANTHROPIC_BASE_URL: endpoint } : {}),
        ...claudeSkillEnv(session, skillRoot, endpoint),
        ...metaClaudeEnv(session)
      },
      // 1M rides the CLI's `[1m]` model suffix — the same lever as Claude
      // Code's own 1M picker: it sets the client-side window to 1M and the
      // CLI adds the API-side signaling itself. The `betas` Option is a
      // trap here: the CLI drops user-supplied betas on subscription auth
      // ("API key users only"), so a beta-based request silently fell back
      // to a 200k window and overflowed at ~180k.
      // A Meta row's window is native (catalog `vendor`): `[1m]` is never appended to it.
      model: session.context1m && !isMetaModel(session.provider, session.model) ? `${session.model}[1m]` : session.model,
      cwd: session.cwd,
      // With no title the CLI sends the whole first message again, uncached, to the thread's model for one nobody reads.
      // It travels in `initialize`, not the argv, so the warm shape does not change. A later rename is not followed.
      ...(session.title?.trim() ? { title: session.title.trim() } : {}),
      effort: claudeEffort(session.provider, session.model, session.reasoning),
      includePartialMessages: true,
      permissionMode: PERMISSION_MODE[session.permission],
      ...(session.permission === 'auto' ? { allowDangerouslySkipPermissions: true } : {}),
      // A research tree in a worktree project writes its report and angle
      // files at the workspace root, outside this cwd.
      ...(writeRoots.length ? { additionalDirectories: writeRoots } : {}),
      canUseTool,
      hooks: {
        PreToolUse: [
          // The CLI ends a hook after ten minutes unless the matcher says
          // otherwise, and the question then closed with no answer: a
          // question waits for its answer for as long as a timer can hold.
          { matcher: 'AskUserQuestion', hooks: [askUserQuestionHook], timeout: QUESTION_HOOK_TIMEOUT_S },
          { matcher: EDIT_TOOLS.join('|'), hooks: [masterEditHook, folderConfigHook] },
          { matcher: 'Bash', hooks: [longSleepHook] },
          { matcher: LANDS, hooks: [unreadNoteHook] },
          { matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash', hooks: [baselineHook] },
          ...(session.permission === 'auto' ? [{ matcher: 'Bash', hooks: [guardHook] }] : [])
        ],
        PostToolUse: postToolUseHooks(bashTailHook, async (hookInput) => {
          state.testNotes.calls = (state.testNotes.calls ?? 0) + 1
          noteChange(String((hookInput as { tool_name?: unknown }).tool_name), (hookInput as { tool_input?: { command?: unknown } }).tool_input, state.testNotes)
          const ended = await endedWaitResult(state, hookInput, (taskId) => q.stopTask(taskId))
          return whisperHookOutput(state, hookInput, ended)
        }),
        // Session crons only surface here (see stopHookFor).
        Stop: [{ hooks: [stopHookFor(watchedCtx, state)] }]
      },
      extraArgs: claudeExtraArgs(origin),
      ...(session.nativeId ? { resume: session.nativeId } : {}),
      // App tools (docs/PLAN-2.md M10): every claude session can list/read
      // sibling threads and start new ones. Orchestrators additionally get
      // the spawn/supervise toolset (docs/PLAN.md M6) + router rubric.
      ...(session.agentType === 'orchestrator'
        ? (() => {
            // The user's conduct rules are enforced, not suggested: an
            // orchestrator that may not edit or shell simply loses those
            // tools. (Prompt text explains the denial to the model.)
            const conduct = rulesFor(session).conduct
            const denied = [
              // Native subagent lanes are invisible — the fleet is the only
              // sanctioned way to run subagents. The SDK renamed the tool
              // Task → Agent in the Fable-era CLI; deny both spellings.
              'Task',
              'Agent',
              ...(conduct.selfEdit ? [] : EDIT_TOOLS),
              ...(conduct.selfShell ? [] : ['Bash'])
            ]
            return {
              mcpServers: {
                orchestrator: orchestratorMcp(session),
                app: appToolsMcp(session)
              },
              allowedTools: [...ORCHESTRATOR_TOOLS, ...APP_TOOLS, ...webTools],
              disallowedTools: denied,
              systemPrompt: {
                type: 'preset' as const,
                preset: 'claude_code' as const,
                append: orchestratorPrompt(session)
              }
            }
          })()
        : session.threadType === 'implementation' ||
            session.threadType === 'chat' ||
            session.threadType === 'planning' ||
            session.threadType === 'project-plan' ||
            session.threadType === 'research' ||
            session.threadType === 'prototype'
          ? {
              // Implementation, chat, planning, research AND prototype threads spawn
              // subagents through the same toolset — never by shelling out
              // to another model's CLI, and never invisibly through the
              // built-in Task tool. Every delegation grows the fleet panel.
              mcpServers: {
                orchestrator: orchestratorMcp(session),
                app: appToolsMcp(session)
              },
              allowedTools: [...ORCHESTRATOR_TOOLS, ...APP_TOOLS, ...webTools],
              // Native subagent lanes are invisible to the user — the whole
              // point of spawn_agent is a visible, steerable session. The
              // tool is Task in older CLIs, Agent in the Fable era.
              disallowedTools: ['Task', 'Agent'],
              systemPrompt: {
                type: 'preset' as const,
                preset: 'claude_code' as const,
                append:
                  session.threadType === 'chat'
                    ? chatSpawnPrompt(session)
                    : session.threadType === 'planning'
                      ? planningSpawnPrompt(session)
                      : session.threadType === 'project-plan'
                        ? projectPlanSpawnPrompt(session)
                        : session.threadType === 'research'
                        ? researchSpawnPrompt(session)
                        : session.threadType === 'prototype'
                          ? prototypeSpawnPrompt(session)
                          : implementerSpawnPrompt(session)
              }
            }
          : {
              mcpServers: { app: appToolsMcp(session) },
              allowedTools: [...APP_TOOLS, ...webTools],
              // a subagent with no thread type takes this branch and no mechanicsFor: COMPUTER_MECHANICS rides alone
              ...(computer ? { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: computer } } : {})
            })
    }

    // The Mac bridge's tools, when this thread (or its parent) may reach a Mac (macTools.ts).
    // A Work thread gets them only when its workspace may use that Mac (work/scope.ts).
    // A model-test attempt reaches no Mac.
    if (!isFenced(session.id) && (!fencedSession(session) || mayUseFarDesktop(session, null))) withMacTools(options, session)
    // Work's tools, when the thread's scope has any (apptools.ts): none for a code thread, whose options stay as built.
    withWorkTools(options, session)
    // His own servers this thread is not to start (userServers.ts), never a name one of the app's own servers bears.
    // A fenced thread loads none of his at all (fenceWorkOptions): there is nothing to hold back.
    if (!fencedSession(session) && !isFenced(session.id)) {
      const held = userServersHeldBack('claude', session).filter((name) => !Object.hasOwn(options.mcpServers ?? {}, name))
      if (held.length) options.extraArgs = claudeExtraArgs(origin, held)
    }
    // A project thread born the one kind reads its repo's CLAUDE.md, which the fence's user-only tier never loads
    // (work/oneKind.ts). Before the fence, so the standing rule stays last. A job's thread that reads the repo's own
    // tier (`jobThreadTier`) has the file itself, with its nested files: no copy beside it.
    // Only where the tier will be read (a host with no skills root reads none), and never under his hold on sends.
    const repoTier = jobThread && !!skillRoot?.work && jobThreadTier(session) && !ownHoldAtStart(session)
    if (fencedSession(session)) startedWithRepoHooks(session, repoTier)
    if (!repoTier) withRepoInstructions(options, session)
    // Below full access the repo's tier is not read: its word on commit trailers is carried alone (`repoTrailerSettings`).
    if (jobThread && !repoTier && session.scope !== 'work' && options.extraArgs?.settings) {
      const trailers = repoTrailerSettings(session.cwd)
      if (Object.keys(trailers).length) {
        try {
          options.extraArgs = { ...options.extraArgs, settings: JSON.stringify({ ...(JSON.parse(options.extraArgs.settings) as Record<string, unknown>), ...trailers }) }
        } catch {
          // flag settings that do not read are left as built
        }
      }
    }
    // His own plain thread in a repo that has a job's things holds the rule on whose word counts (work/preamble.ts).
    withPlainJobRule(options, session)
    // The notes of its job and that job's repos beside its own (work/shelf.ts). Before the fence, so the standing rule stays last.
    withThreadNotes(options, claudeNotesOf(session))
    // His own servers a job's thread is handed (openServers.ts), under his switches for the job: none for a
    // narrowed thread, a model-test attempt, a reviewer or the sister, and never under a name one of the app's own bears.
    const mayOpen = fencedSession(session) && !isFenced(session.id) && !isReviewSeat(session.id) && !sisterHooks.current?.masterOf(session.id)
    const handed = mayOpen ? openServersFor('claude', session, narrowed) : null
    for (const [name, config] of Object.entries(handed ?? {})) {
      if (!Object.hasOwn(options.mcpServers ?? {}, name)) options.mcpServers = { ...(options.mcpServers ?? {}), [name]: config as NonNullable<Options['mcpServers']>[string] }
    }
    /** The names of his servers this thread's CLI mounts. */
    const mine = Object.keys(handed ?? {}).filter((name) => options.mcpServers?.[name] === handed![name])
    // The fence around a Work thread, last: every server it mounts is in the options by now.
    fenceWorkOptions(options, session, skillRoot, async (toolName) => {
      // One of his own servers: his switch for the workspace is asked now, since the CLI keeps what it mounted (openServers.ts).
      const server = mcpServerOfTool(toolName)
      if (server && mine.includes(server)) return ownServerGone(session, server)
      // The Mac bridge's tools, and computer use when this host has none of its own and carries it to a Mac:
      // allowed only while the workspace may use that Mac, asked now and not only at the spawn.
      const far = toolName.startsWith('mcp__mac__') || (toolName.startsWith('mcp__app__computer') && !computerHooks.current?.available())
      if (!far) return null
      // A mac_* call may name another computer: MacTools judges the one it goes to, at every call.
      const mac = toolName.startsWith('mcp__mac__') ? null : (macToolsHooks.current?.macPeerOf(session.id).macPeer ?? null)
      try {
        const allowed = mac ? await confirmFarDesktop(session, mac) : mayUseFarDesktop(session, null)
        return allowed ? null : `${toolName} is not available: this workspace may not use that Mac (its Work settings).`
      } catch (err) { return err instanceof Error ? err.message : 'Could not check this job’s Work settings.' }
    }, narrowed, (server) => (mayOpen ? ownServerRefusal('claude', session, server, narrowed) : null), jobThread ? { repoTier } : null)
    // One of them was down at its last word: this start gives servers 1.5 s, not 3. In that time 96% of starts have every good server up; the rest come as they connect.
    // One whose sign-in was refused three times in a row is not among them: it joins once the first turn has begun (refusedSignIns.ts).
    const configDir = options.env?.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
    const countRefused = countRefusals(Object.fromEntries(mine.map((name) => [name, options.mcpServers![name]!])), configDir)
    let late = takeRefused(options, mine, configDir)
    if (ownServerDown('claude', mine.filter((name) => !late || !Object.hasOwn(late, name)))) options.env = { ...options.env, CLAUDE_CODE_MCP_STARTUP_WAIT_MS: '1500' }
    // His hold on sends through his own servers, after the fence: such a call waits for his press (openServers.ts).
    if (mine.length) options.hooks = { ...(options.hooks ?? {}), PreToolUse: [...(options.hooks?.PreToolUse ?? []), { hooks: [holdOwnSends(mine, (tool) => ownSendHeld(session, tool), (req) => ctx.requestApproval(req), repoTier)] }] }
    // A master's sister (docs/agents/sister.md): her options replace all of the above, last, so nothing added survives.
    const sisterMaster = sisterHooks.current?.masterOf(session.id) ?? null
    if (sisterMaster) releaseAppTools(options.mcpServers?.app)
    if (sisterMaster) sisterClaudeOptions(options, sisterHooks.current!.server(session.id, sisterMaster), sisterHooks.current!.prompt(sisterMaster))
    // The fence around a fenced model-test attempt and its helpers (modelTests/fence.ts), last as the Work fence is.
    // An attempt with the fence off (his default) gets none of it: it is a thread like any he starts.
    if (isFenced(session.id)) {
      const config = trialClaudeConfig(session.id, skillRoot?.dir ?? join(homedir(), '.claude'))
      fenceTrialOptions(options, { prefix: trialShellPrefix(session.id, session.cwd, options.env ?? process.env, config), network: trialNetwork(session.id), config })
    }
    // A review seat, last of all: its fence takes away whatever the thread's kind gave (reviews/engine.ts).
    const reviewSeat = isReviewSeat(session.id)
    fenceReviewSeat(options, reviewSeat)
    // Every CLI spawn goes through the warm pool (claudeWarm.ts): a fresh
    // thread whose traffic our own gateway routes (the owner's, or no shim)
    // adopts the warm process of the SDK's exact spec when one waits, and
    // its cold spawn is otherwise the shape to keep warm. A resumed thread
    // (`--resume` in its argv) and a thread the shim routes elsewhere spawn
    // cold and warm nothing.
    const gw = gateway()
    // The CLI process behind this handle, for its pid (admission.ts samples its RSS).
    let cli: ChildProcess | null = null
    const own = gw?.url('claude')
    // A Work thread spawns cold: a process kept warm since an earlier start read the Work root before this one put it back.
    // A model-test attempt spawns cold: its env and folder are its own, and a warm process of them serves no one.
    const warmable = !sisterMaster && !fencedSession(session) && !reviewSeat && !isTrial(session.id) && !session.nativeId && !!gw && !!endpoint && !!own && (gw.status().owner || endpoint.startsWith(own))
    options.spawnClaudeCodeProcess = (spawnOpts) => {
      state.mcpStartedAt = performance.now()
      // A model-test attempt's CLI starts inside the outer wall (modelTests/wall.ts), its own folder and config alone in reach.
      const launch = isFenced(session.id)
        ? trialLaunch({ sessionId: session.id, cwd: session.cwd, harness: 'claude', command: spawnOpts.command, args: spawnOpts.args, env: spawnOpts.env, config: spawnOpts.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude') })
        : null
      const spawned = spawnOrAdoptClaude(
        { command: launch?.command ?? spawnOpts.command, args: launch?.args ?? spawnOpts.args, cwd: spawnOpts.cwd, env: spawnOpts.env },
        (spawnOpts as { signal?: AbortSignal }).signal,
        { thread: session.id, scope: ctx.route ? { thread: session.id, ...ctx.route, model: session.model } : null, warmable }
      )
      cli = spawned.proc
      skillsGeneration = spawned.skillsGeneration
      // The send's phase line says whether the process was adopted warm or spawned cold.
      ctx.mark?.('handle', spawned.warmId ? 'warm' : 'cold')
      setPhase(ctx, state, spawned.warmId ? 'initializing' : 'cli-starting')
      return cli as unknown as SpawnedProcess
    }
    // The app server's add-on tools stop following the store when this handle ends (apptools.ts).
    const releaseApp = (): void => releaseAppTools(options.mcpServers?.app)
    let q: ReturnType<typeof query>
    try {
      q = sdk.query({ prompt: input, options })
    } catch (err) {
      releaseApp()
      throw err
    }

    // Overdue-result watchdog. The CLI has been seen going silent AFTER the
    // reply fully streamed — result never sent, process alive at 0% CPU
    // (both observed wedges carried oversized image attachments). Once the
    // final tool-free assistant message lands, the result is due within
    // moments: after 45s of silence, nudge the CLI's stdin with a benign
    // control request (that has shaken a queued result loose before); after
    // 90s, settle the thread ourselves and put the process down — the next
    // send resumes the conversation in a fresh one.
    const NUDGE_AFTER_MS = 45_000
    const RECOVER_AFTER_MS = 90_000
    const stopWatchdog = claudeWatchdogTicker.add(() => {
      if (disposed) return
      // A message pushed with nothing back at all for FIRST_OUTPUT_MS: the
      // CLI took the text and went silent. Settle, put the process down;
      // the registry re-queues the message once into a fresh harness.
      if (firstOutputOverdue(state, Date.now())) {
        returnWhispers(ctx, state)
        state.working = false
        state.watching = false
        state.sentAt = null
        state.armedAt = null
        emit({ type: 'error', message: FIRST_OUTPUT_SILENCE })
        emit({ type: 'status', status: 'idle' })
        abort.abort()
        return
      }
      if (!state.working || state.armedAt === null) return
      const quiet = Date.now() - state.armedAt
      if (quiet >= RECOVER_AFTER_MS) {
        returnWhispers(ctx, state)
        state.working = false
        state.watching = false
        state.armedAt = null
        emit({ type: 'error', message: 'the harness never reported the turn done — recovered' })
        emit({ type: 'status', status: 'idle' })
        abort.abort()
      } else if (quiet >= NUDGE_AFTER_MS && !state.nudged) {
        state.nudged = true
        void q.getContextUsage().catch(() => {})
      }
    })

    // While the thread watches, its forgotten tasks are checked on a timer,
    // not only at a turn's end.
    const stopForgotten = startForgottenTimer(watchedCtx, state)

    // A recovered or ended harness can't take another message — send()
    // reports it so the registry boots a fresh process (resume carries the
    // conversation over).
    let dead = false
    abort.signal.addEventListener('abort', () => {
      dead = true
    })

    // Set by dispose(): the registry has moved on (continue-run boots a
    // replacement handle). The dying process's stream still winds down
    // after that — anything it emits now would land AFTER the new
    // handle's 'running' and flip the session back to error/idle while
    // the resumed turn is streaming. A disposed handle stays mute.
    let disposed = false

    // The resume id names a transcript this host does not have. Tell the
    // registry: it forgets the id and reboots fresh with the thread's own
    // transcript as context once this turn has settled. Once per handle.
    let nativeLost = false
    const markNativeLost = (): void => {
      if (nativeLost || !session.nativeId) return
      nativeLost = true
      emit({
        type: 'error',
        message: `this host has no transcript for the thread's native session ${session.nativeId}; a fresh one starts with the thread's own history as context`
      })
      ctx.nativeSessionLost?.()
    }

    const askOwnServers = (): void =>
      void q.mcpServerStatus().then((listed) => {
        noteOwnServers('claude', listed)
        countRefused(listed)
      }, () => {})
    /** The app's own servers go with them: the call drops every one it does not name, and the SDK keeps those it has. `connectInBackground` is in the SDK and not in its types: without it the turn's next request waits until each has settled. */
    const handOver = (servers: NonNullable<Options['mcpServers']>): void => {
      const all = { ...options.mcpServers, ...servers }
      void (q.setMcpServers as (servers: typeof all, how: { connectInBackground: true }) => Promise<unknown>).call(q, all, { connectInBackground: true }).then(
        // a turn shorter than the CLI's tries ends before their word
        () => void setTimeout(() => void (disposed || askOwnServers()), REFUSAL_TAKES_MS).unref(),
        () => void (disposed || console.warn(`[claude] ${session.id}: a server of his did not join`))
      )
    }

    // Drain the harness stream for the life of the session.
    void (async () => {
      try {
        for await (const msg of q) {
          if (disposed) continue
          handleMessage(watchedCtx, state, msg)
          if (msg.type === 'system' && msg.subtype === 'init') {
            noteClaudeInit(q)
            countRefused(msg.mcp_servers)
            if (late) handOver(late)
            late = null
          }
          // A server the first init left connecting (a dead sign-in takes the CLI 10 s) has said how it fared by the turn's end.
          if (msg.type === 'result' && mine.length) askOwnServers()
          if (
            msg.type === 'result' &&
            msg.subtype === 'error_during_execution' &&
            msg.errors?.some((text) => LOST_NATIVE_SESSION.test(text))
          ) {
            markNativeLost()
          }
          const step = overflowRecovery(state, msg)
          if (step?.kind === 'fail') emit({ type: 'error', message: CONTEXT_OVERFLOW_MESSAGE })
          else if (step?.kind === 'interrupted') emit({ type: 'error', message: ORDER_NOT_RESENT_MESSAGE })
          else if (step) {
            state.working = true
            emit({ type: 'status', status: 'running' })
            if (step.kind === 'compact') input.push('/compact')
            else input.push(step.turn.text, step.turn.attachments)
          }
        }
        // Stream over without a dispose: the process died, or the SDK
        // dropped it. A turn still open shows "working" for ever unless it
        // is settled here; a watch's tasks died with the process; the
        // registry hears the harness is gone either way (settleStreamEnd).
        // `dead` first: the registry reads alive() to tell this handle from
        // a replacement, and finally has not run yet.
        if (!disposed) {
          dead = true
          settleStreamEnd(watchedCtx, state)
        }
      } catch (err) {
        // A watchdog abort already settled the status — swallow its throw.
        if (disposed || abort.signal.aborted) return
        dead = true
        // emit persists to SQLite; if THAT is what threw (a locked
        // database), a bare retry here would kill the drain loop entirely
        // and freeze the thread on "Working…" with nothing logged.
        try {
          settleStreamEnd(watchedCtx, state, err)
          if (err instanceof Error && LOST_NATIVE_SESSION.test(err.message)) markNativeLost()
        } catch {
          setTimeout(() => {
            try {
              emit({ type: 'status', status: 'error' })
            } catch {
              // the log has bigger problems; the boot reset will settle it
            }
          }, 5_000)
        }
      } finally {
        dead = true
        stopWatchdog()
        stopForgotten()
        goalWatch.close()
        releaseApp()
      }
    })()

    /**
     * At a turn's start: the scope's pointer names another generation than the
     * one the CLI loaded, so it re-reads its skills. Acknowledged by the
     * generation asked for, so a move during the reload is the next send's;
     * a failure or the deadline leaves it to the next send and the turn goes on.
     */
    const reloadSkillsIfMoved = async (): Promise<void> => {
      if (!skillRoot || skillsGeneration === null) return
      const wanted = claudeSkillsGeneration(skillRoot.workspaceId)
      if (!wanted || wanted === skillsGeneration) return
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([
          q.reloadSkills(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`no answer in ${SKILL_RELOAD_MS / 1000} s`)), SKILL_RELOAD_MS)
          })
        ])
        skillsGeneration = wanted
      } catch (err) {
        console.warn(`[claude] ${session.id}: skills reload failed: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        clearTimeout(timer)
      }
    }

    /** Calls the harness confirmed it moved to the background (backgroundCall). */
    const movedCalls = new Set<string>()
    return {
      confirmsSteers: true,
      carriesSteers: true,
      async whisper(text: string, opts?: { untilRead?: boolean }): Promise<boolean> {
        if (dead || disposed) return false
        if (!opts?.untilRead) return whisperInto(state, text)
        return new Promise<boolean>((resolve) => {
          if (!whisperInto(state, text, resolve)) resolve(false)
        })
      },
      async send(text: string, attachments?: Attachment[], opts?: SendOpts): Promise<void> {
        if (dead) throw new Error('harness gone')
        // A steer into a CLI with no turn open runs as a turn of its own;
        // into an open turn it is read after the running call (announcesSend).
        // A host send (`still`) takes the turn only once its text goes in: until then the CLI and the row are as they
        // were, so a stand-down has nothing to put back and his word meanwhile opens a turn of its own.
        const host = opts?.still !== undefined
        const midTurn = state.working
        let announces = false
        const take = (): void => {
          announces = announcesSend(state)
          state.working = true
          noteSend(state)
          if (!announces) return
          emit({ type: 'status', status: 'running' })
          // Until the CLI's init has come once, the wait is its boot; on a live
          // CLI it is the provider's. Said again after the running, before
          // anything is awaited (nothing yet when the spawn is still to come).
          const word = phaseAfterSend(state)
          if (word) {
            state.phase = null
            setPhase(ctx, state, word)
          }
        }
        if (!host) take()
        // The store moved since the CLI loaded its skills: it re-reads them before this turn (never mid-turn).
        if (!midTurn) await reloadSkillsIfMoved()
        // The harness only runs a LEADING /command natively; mid-message
        // and additional skill references get expanded server-side.
        // A forward is data: none of its /names is a request (SendOpts.literal).
        const expanded = opts?.literal ? text : await expandSlashRefs('claude', session.cwd, text, { skillTool: fencedSession(session) })
        const steerId = opts?.steerId
        const uuid = steerId && state.cancelledSteers.delete(steerId) ? randomUUID() : steerId
        if (steerId && uuid) state.steers.set(uuid, { afterResult: !midTurn, ...(uuid !== steerId ? { as: steerId } : {}) })
        // A host send asks once more at the point of enqueue: his Stop during the reload or the expansion wins.
        if (opts?.still && !opts.still()) {
          if (steerId && uuid) state.steers.delete(uuid)
          throw new SendStoodDown()
        }
        if (host) take()
        if (host ? announces : !midTurn) {
          state.lastTurn = { text: expanded, ...(attachments?.length ? { attachments } : {}), ...(opts?.order ? { order: true } : {}) }
          state.resent = false
        }
        input.push(expanded, attachments, uuid)
        // The send that opens the turn arms the first-output timer, and the timer keeps that send's record alone.
        if (announces) {
          state.sentAt = Date.now()
          state.retry = opts?.retry
        }
      },
      watched: () => state.retry,
      interrupt(): void {
        void q.interrupt()
      },
      async interruptHeld(): Promise<string[]> {
        // The SDK's typing has no options yet; its runtime passes cancel_queued
        // (CLI capability interrupt_cancel_queued_v1).
        return cancelHeld((o) => (q.interrupt as (o: { cancelQueued: boolean }) => Promise<{ cancelled?: string[] } | void>)(o), state)
      },
      async stopTask(taskId: string): Promise<void> {
        if (dead) throw new Error('harness gone')
        // The CLI's stopped notification retires the task (retireTask).
        await q.stopTask(taskId)
      },
      // Ctrl+B for one call (Query.backgroundTasks): the call returns at once
      // with "manually backgrounded" as its result, the turn goes on (and
      // reads a steer waiting on the input), the task runs on and wakes the
      // model with its notification. The task level arrives before this
      // resolves, so the task is released first.
      async backgroundCall(callId: string): Promise<boolean> {
        // A call already moved is a background task now: asking again would only undo that. A wait the host is
        // ending returns by itself.
        if (dead || disposed || movedCalls.has(callId) || state.endedWaits.has(callId)) return false
        releaseMoved(state, callId)
        let moved = false
        try {
          moved = await q.backgroundTasks(callId)
        } finally {
          if (!moved) {
            // The tool timeout moved it in the same moment and a level listed it: it holds nothing.
            for (const id of keepForeground(state, callId)) {
              if (!state.tasks.has(id)) continue
              const before = liveKey(state)
              state.tasks.delete(id)
              liveSetChanged(ctx, state, before)
            }
          } else movedCalls.add(callId)
        }
        return moved
      },
      // The same move, for a command that only waits: its result is ours and the rest of it is stopped
      // (endedWaitResult). The model alone needs to know, so its task is housekeeping: no row, no hold, no wake.
      async endWait(callId: string, result: string): Promise<boolean> {
        const taskId = [...state.known].find(([, info]) => info.callId === callId)?.[0]
        if (dead || disposed || !taskId || movedCalls.has(callId) || state.moved.has(callId)) return false
        state.endedWaits.set(callId, { taskId, result })
        state.ambient.add(taskId)
        let moved = false
        try {
          moved = await q.backgroundTasks(callId)
        } finally {
          if (moved) movedCalls.add(callId)
          else {
            state.endedWaits.delete(callId)
            state.ambient.delete(taskId)
          }
        }
        return moved
      },
      approve(requestId: string, allow: boolean, reason?: string): boolean {
        const finish = pendingApprovals.get(requestId)
        finish?.(allow, false, reason)
        return !!finish
      },
      answer(requestId: string, answers: string[][] | null): boolean {
        const finish = pendingQuestions.get(requestId)
        finish?.(answers)
        return !!finish
      },
      async setGoal(condition: string): Promise<void> {
        if (dead) throw new Error('harness gone')
        // `/goal` runs as a full turn — the CLI injects a start-working
        // prompt and the model begins immediately. Confirmation lands in
        // the transcript as a goal_status entry, never here.
        state.working = true
        emit({ type: 'status', status: 'running' })
        input.push(`/goal ${condition.replace(/\s+/g, ' ').trim()}`)
      },
      async clearGoal(): Promise<void> {
        if (dead) throw new Error('harness gone')
        state.working = true
        emit({ type: 'status', status: 'running' })
        input.push('/goal clear')
      },
      async compact(): Promise<void> {
        if (dead) throw new Error('harness gone')
        // `/compact` runs as a turn of its own: compaction events mark its
        // start and end, and the result message settles the status.
        state.working = true
        emit({ type: 'status', status: 'running' })
        input.push('/compact')
      },
      async contextUsage(): Promise<unknown> {
        // The /context breakdown, straight from the harness — except the
        // window size, which reflects the SESSION'S MODE, not the SDK's
        // stale model table (claudeWindow: trigger, meter, and driver all
        // answer from the same session field).
        const usage = (await q.getContextUsage()) as {
          totalTokens: number
          maxTokens: number
          percentage: number
        }
        const target = claudeWindow(session)
        if (usage.maxTokens !== target) {
          usage.maxTokens = target
          usage.percentage = (usage.totalTokens / target) * 100
        }
        return usage
      },
      alive(): boolean {
        return aliveOf(dead, cli)
      },
      quiet: () =>
        !state.working &&
        !state.pendingSend &&
        state.tasks.size === 0 &&
        state.foreground.size === 0 &&
        state.crons.length === 0 &&
        state.steers.size === 0 &&
        state.pendingWhispers.length === 0,
      holdsHarness: () => !dead && liveWork(state),
      pid(): number | null {
        return cli && cli.exitCode === null && !cli.killed ? (cli.pid ?? null) : null
      },
      async dispose(): Promise<void> {
        disposed = true
        stopWatchdog()
        stopForgotten()
        releaseApp()
        clearSettle(state)
        clearNoticeResult(state)
        state.steers.clear()
        returnWhispers(ctx, state)
        for (const finish of [...pendingApprovals.values()]) finish(false, true)
        for (const finish of [...pendingQuestions.values()]) finish(null)
        input.close()
      }
    }
  }
}
