import { MspError } from '@muse-code/sdk'
import { isReviewSeat, REVIEW_SEAT_NO_DOOR } from '../reviews/seats'
import type {
  ApprovalRequestParams,
  ApprovalUpdatedParams,
  Item,
  ItemDeltaParams,
  Notification,
  Request,
  SessionContextUsageParams,
  SessionResumeResult,
  SessionStartResult,
  SubscriptionUsage,
  TurnCompletedParams,
  TurnModelRetryScheduledParams,
  TurnStartResult,
  UserInputRequestParams
} from '@muse-code/sdk/dist/src/msp'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Attachment, BackgroundTask } from '@shared/events'
import { fencedSession } from '@shared/work/ids'
import { bridgeMcpConfig } from '../apptools'
import { httpAppTools } from './harness/httpAppTools'
import { harnessDeniedOf } from '../work/narrowing'
import { notesWordsOf } from './threadNotes'
import { WORK_STANDING_RULE } from '../work/preamble'
import { expandSlashRefs } from '../slash'
import { museConfigDirFor, museDirKind, museSkillsFor, museWorkDirs, museWorkRefusal, recaptureMuseDir, userMuseConfigDir, type MuseWorkDirs } from '../museConfigDirs'
import { exitWords, spawnMuseHost, type MuseHost } from './harness/museHost'
import { declaredUpTo, museSettingsServers, startOwnServers } from './harness/ownServers'
import {
  answersOf,
  approvalChoice,
  approvalTitle,
  commandOf,
  foldDelta,
  foldItem,
  questionsOf,
  reasoningEffortOf,
  retryWords,
  SERVE_ARGS,
  serveArgs,
  serverNameTaken,
  sessionResumeParams,
  sessionStartParams,
  turnError,
  turnInput,
  type SessionFacts
} from './harness/museProtocol'
import { createTranslator } from './harness/toAgentEvent'
import { FIRST_OUTPUT_SILENCE } from './silence'
import type { DriverCtx, DriverHandle, HarnessDriver, SendOpts } from './types'
import { SendStoodDown, SteerUncertain } from './types'

/**
 * HarnessDriver for Meta's Muse Code: one `muse serve` per thread over the
 * Muse Session Protocol (harness/museHost.ts spawns it through the SDK and
 * keeps the raw connection; harness/museProtocol.ts is the pure mapping).
 *
 *   start      spawn + initialize; `session/resume` by the thread's native
 *              id (not found → the registry forgets it and this starts
 *              fresh), else `session/start` with the thread's permission
 *              profile, and the app-tools bridge and his own servers
 *              (harness/ownServers.ts) as session MCP servers.
 *   send       `turn/start` (effort on every turn, `ifBusy: queue`); a
 *              steer mid-turn is `turn/steer` on the live turn, received
 *              when its `userMessage` item lands (its commandId is ours).
 *   interrupt  `turn/cancel`; compact `session/compact`; stopTask `task/stop`;
 *              backgroundCall `task/background` (a steer moves the running
 *              command aside, sessions.ts backgroundRunning): the task is
 *              listed and the turn ends in watching, until its item
 *              completes and Muse starts a turn of its own with the result.
 *   approvals  `approval/requested` → ctx.requestApproval → `approval/decide`
 *              with the request's own approved/denied choice; a stage
 *              advance (`approval/updated`) re-sends the decision.
 *   questions  `userInput/requested` → question-request; `userInput/answer`.
 *   usage      `usage/changed` → ctx.observeUsage (the 5h and weekly
 *              windows), a quota stop → ctx.observeLimit until it lifts.
 *
 * PERMISSION → the CLI's profile: safe and edits ride `:ask-me` (safe asks
 * for everything the policy leaves open, edits only for what the profile
 * marks restricted), auto is `:unrestricted` (no sandbox, no prompts).
 */
export const museDriver: HarnessDriver = { id: 'muse', start }

/**
 * Why a thread a pillar narrowed (`WorkModule.harnessDenied`, a mail chat)
 * cannot run on Muse, or null: the Muse Session Protocol has no way to deny
 * a built-in (`SessionStartParams` takes a permission profile the host's
 * catalog already holds, and none is a no-shell one), so the thread is
 * refused rather than started with its shell.
 */
export function museNarrowRefusal(denied: readonly string[]): string | null {
  return denied.length ? `refused: Muse Code cannot be kept from ${denied.join(', ')}, which this thread may not use. Start it on Claude.` : null
}

/** A message pushed this long ago with nothing back: the row errors and the registry re-queues it once. */
export const FIRST_OUTPUT_MS = 60_000

/** After the last moved command ended with no turn open, how long to wait for Muse's own turn before the watch ends. */
const WATCH_SETTLE_MS = 5_000

/** What a steer may send to the background: Muse's shell tool, a shell the person ran, a subagent.
 *  Never another tool that happens to take a `command` (an MCP tool reads as a shell row here). */
const movable = (item: Item): boolean => item.kind === 'subagent' || item.kind === 'userShell' || (item.kind === 'toolCall' && /^(?:bash|shell)$/.test(item.tool ?? ''))

/** TEMP_CODE_MUSE_TRACE=1 logs one line per frame each way. */
const TRACE = process.env.TEMP_CODE_MUSE_TRACE === '1'

/** A message with the fence's standing rule ahead of it: what a Muse thread inside the fence reads after a compaction. */
export const museWithStandingRule = (text: string): string => `${WORK_STANDING_RULE}\n\n${text}`

async function start(ctx: DriverCtx): Promise<DriverHandle> {
  const { session, emit } = ctx
  const translator = createTranslator(ctx)
  // One config dir per (account, skills scope), its skills the store's (museConfigDirs.ts).
  const skills = museSkillsFor(session)
  // A Work thread runs fenced (museConfigDirs.ts museWorkDirs): its own config and data dirs, and an empty app-owned
  // git repo as the primary root and cwd, its folder an extra root. The dirs are put back before every `muse serve`.
  // A marked code thread runs inside the same fence (fencedSession, docs/agents/workspace-links.md).
  const work = fencedSession(session)
  /** The rule is owed: a compaction ended since it was last said (see `onItem`), or this start resumes a thread that may
   *  have compacted before it. The next message that Muse takes carries it. */
  let ruleOwed = work && !!session.nativeId
  /** The notes of the thread's job and that job's repos (threadNotes.ts), owed to its first message and again after a compaction: read when they are said. */
  let notesOwed = !session.nativeId
  const workRefusal = work ? museWorkRefusal() : null
  if (workRefusal) throw new Error(workRefusal)
  const narrowRefusal = work ? museNarrowRefusal(harnessDeniedOf(session.id)) : null
  if (narrowRefusal) throw new Error(narrowRefusal)
  const account = ctx.route?.account ?? null
  const workDirs = (): MuseWorkDirs => museWorkDirs(session.id, account, skills?.scope, skills?.pointer ?? null)
  let fence = work ? workDirs() : null
  const configDir = fence ? fence.configDir : museConfigDirFor(account, skills?.scope, skills?.pointer ?? null)
  const roots = fence ? [fence.root, realpathSync(session.cwd)] : null
  const stdioEntry = bridgeMcpConfig(session.id, { computerImages: 'parts' })
  const appTools = await httpAppTools(session.id, stdioEntry)
  // A review seat's token goes over muse serve's own pipe, never into a bridge child's environment (reviews/engine.ts).
  if (isReviewSeat(session.id) && !appTools) throw new Error(REVIEW_SEAT_NO_DOOR)
  const facts: SessionFacts = {
    cwd: session.cwd,
    model: session.model,
    // A review seat rides the narrowest profile (`:ask-me`): whatever it then asks is denied by the registry (reviews/seats.ts).
    permission: isReviewSeat(session.id) ? 'safe' : session.permission,
    // Served by the app's own HTTP endpoint (appMcpHttp.ts), else by the stdio bridge child muse starts.
    bridge: appTools ? { url: appTools.url, headers: { Authorization: `Bearer ${appTools.token}` } } : stdioEntry,
    ...(roots ? { roots } : {})
  }
  // His own servers (harness/ownServers.ts), but for a name Muse has by itself in a plain thread and would refuse twice.
  const own = await startOwnServers(ctx, { taken: work ? [] : [...museSettingsServers(join(configDir ? join(configDir, 'muse') : userMuseConfigDir(), 'settings.json')), ...declaredUpTo(session.cwd)] })
  facts.own = own.entries
  const closeTools = (): void => {
    appTools?.close()
    own.close()
  }

  let disposed = false
  let host: MuseHost | null = null
  let nativeId: string | null = null
  let turnOpen = false
  let currentTurnId: string | null = null
  let firstFrame = false
  let watchdog: NodeJS.Timeout | null = null
  const itemKinds = new Map<string, Item['kind']>()
  /** A running shell command's or subagent's call id → its item, whose id is its task id (`task/background`). */
  const callItems = new Map<string, { itemId: string; label: string; kind: BackgroundTask['kind']; command?: string }>()
  /** Commands the host moved to the background for a steer (backgroundCall), by item id. Each holds
   *  the thread in watching past its turn; when its item completes, Muse starts a turn of its own
   *  with the result (`turn/started` with no turn open here). */
  const movedTasks = new Map<string, BackgroundTask>()
  let watchSettle: NodeJS.Timeout | null = null
  const clearWatchSettle = (): void => {
    if (watchSettle) clearTimeout(watchSettle)
    watchSettle = null
  }
  const emitTasks = (): void => {
    const items = [...movedTasks.values()]
    emit({ type: 'background-tasks', tasks: items.map((i) => i.label), items })
  }
  /** Nothing moved is left with no turn open: idle, unless a turn starts first. */
  const endWatchSoon = (): void => {
    if (turnOpen || movedTasks.size > 0) return
    clearWatchSettle()
    watchSettle = setTimeout(() => {
      watchSettle = null
      if (disposed || turnOpen || movedTasks.size > 0) return
      emit({ type: 'status', status: 'idle' })
    }, WATCH_SETTLE_MS)
    watchSettle.unref?.()
  }
  const toolOutput = new Map<string, string>()
  /** The call id a running tool item's row goes by (the translator's `callId ?? itemId`), by item: a piece of its
   *  live output is handed to the host under that id, which its row and its result carry. */
  const itemCalls = new Map<string, string>()
  const steers = new Map<string, string>()
  const approvals = new Map<string, { request: ApprovalRequestParams; allow?: boolean; decided: Set<string> }>()
  const questions = new Map<string, { request: UserInputRequestParams; requestId: string }>()
  let questionSeq = 0
  // A question's id is this harness start's own: a later harness of the thread asks under new ids, never an earlier one's.
  const questionStart = Date.now().toString(36)

  const stderrLines: string[] = []
  const onStderr = (chunk: string): void => {
    for (const line of chunk.split('\n')) if (line.trim()) stderrLines.push(line.trim())
    if (stderrLines.length > 20) stderrLines.splice(0, stderrLines.length - 20)
  }

  /** The record of the send that armed the watchdog (SendOpts.retry): what the host sends again on its silence. */
  let watchedRetry: unknown
  const clearWatchdog = (): void => {
    if (watchdog) clearTimeout(watchdog)
    watchdog = null
  }
  const armWatchdog = (): void => {
    clearWatchdog()
    firstFrame = false
    watchdog = setTimeout(() => {
      if (disposed || firstFrame || !turnOpen) return
      emit({ type: 'error', message: FIRST_OUTPUT_SILENCE })
      settle()
      void host?.close()
    }, FIRST_OUTPUT_MS)
  }
  const sawFrame = (): void => {
    if (firstFrame) return
    firstFrame = true
    // The turn spoke: nothing of it is sent again.
    watchedRetry = undefined
    ctx.mark?.('first-message')
    clearWatchdog()
  }

  const settle = (): void => {
    if (!turnOpen) return
    turnOpen = false
    currentTurnId = null
    clearWatchdog()
    emit({ type: 'phase', phase: null })
    translator.settleTurn(movedTasks.size ? 'watching' : 'idle')
  }

  /** The session is open: an exit from here on is the harness's end, not the sandbox restart's. */
  let serving = false
  const onExit = (): void => {
    // The thread's servers end with Muse, a local program of his too: a new child gets new ones.
    if (serving) closeTools()
    if (disposed) return
    // The process took its background tasks with it: nothing is left to watch.
    movedTasks.clear()
    clearWatchSettle()
    const words = host ? exitWords(hostExit ?? { kind: 'crash', exitCode: null, exitSignal: null, stderrTail: stderrLines }) : null
    if (turnOpen) {
      emit({ type: 'error', message: words ?? 'muse serve exited unexpectedly mid-turn' })
      settle()
      return
    }
    if (words) console.log(`[muse] ${session.id}: ${words}`)
    ctx.harnessGone?.()
  }
  let hostExit: Parameters<typeof exitWords>[0] | null = null

  const spawn = async (args: string[]): Promise<MuseHost> => {
    // The first serve's dirs were made above; every later one (the sandbox restart) puts them back again.
    if (work && !fence) fence = workDirs()
    const dirs = fence
    fence = null
    return spawnMuseHost({
      sessionId: session.id,
      cwd: dirs ? dirs.root : session.cwd,
      configDir,
      credentialFile: dirs ? dirs.credentialFile : museDirKind(configDir) === 'account',
      ...(dirs ? { dataDir: dirs.dataDir } : {}),
      args: [...SERVE_ARGS, ...args],
      onStderr,
      onExit: (exit) => {
        hostExit = exit
        onExit()
      }
    })
  }

  // ── boot ────────────────────────────────────────────────────────
  emit({ type: 'phase', phase: 'cli-starting' })
  ctx.mark?.('handle', 'cold')
  try {
    host = await spawn([])
    // No usable sandbox on this host (a Linux box without a bubblewrap the
    // binary can run): every shell call would be refused, so the host runs
    // without one; the thread's worktree and the process guard are the fence.
    const extraArgs = serveArgs(process.platform, host.init)
    if (extraArgs.length) {
      console.log(`[muse] ${session.id}: sandbox unavailable (${host.init.sandboxUnavailableReason ?? 'unknown'}); restarting with ${extraArgs.join(' ')}`)
      await host.close()
      host = await spawn(extraArgs)
    }
  } catch (err) {
    // No host, no thread: its tools leave the endpoint.
    closeTools()
    throw err
  }
  ctx.mark?.('init')
  emit({ type: 'phase', phase: 'initializing' })
  const conn = host.connection

  const command = (method: string, params: Record<string, unknown>, commandId?: string): Promise<Record<string, unknown>> => {
    // A session's servers carry their tokens: its frame is named, not written.
    if (TRACE) console.log(`[muse] ${session.id} → ${method} ${'config' in params ? '' : JSON.stringify(params).slice(0, 160)}`)
    return conn.command(method, params, commandId ? { commandId } : undefined)
  }

  // ── notifications and server requests ───────────────────────────
  const onItem = (phase: 'started' | 'updated' | 'completed', item: Item): void => {
    itemKinds.set(item.itemId, item.kind)
    if (item.kind === 'userMessage' && item.commandId && steers.has(item.commandId)) {
      emit({ type: 'steer', steerId: steers.get(item.commandId)!, state: 'received', how: 'in-turn' })
      steers.delete(item.commandId)
    }
    if (item.kind === 'compaction') {
      if (phase === 'started') emit({ type: 'compaction', phase: 'start', trigger: item.trigger === 'manual' ? 'manual' : 'auto' })
      else if (phase === 'completed') {
        // Muse has no standing place for a thread's own words: a thread inside the fence is told its rule again with
        // the first message after each compaction, which may have taken the first message's, and after a resume
        // (`ruleOwed`, work/preamble.ts).
        if (work) ruleOwed = true
        notesOwed = true
        emit({
          type: 'compaction',
          phase: item.outcome === 'failed' ? 'failed' : 'done',
          ...(typeof item.tokensBefore === 'number' ? { preTokens: item.tokensBefore } : {}),
          ...(typeof item.tokensAfter === 'number' ? { postTokens: item.tokensAfter } : {}),
          ...(typeof item.durationMs === 'number' ? { durationMs: item.durationMs } : {})
        })
      }
      return
    }
    const events = foldItem(phase, item, toolOutput.get(item.itemId) ?? '')
    for (const ev of events) {
      if (ev.type === 'tool.started' || ev.type === 'message.delta') ctx.mark?.('first-content')
      if (ev.type === 'tool.started') itemCalls.set(item.itemId, ev.callId)
      if (ev.type === 'tool.started' && movable(item)) {
        const command = commandOf(item)
        callItems.set(ev.callId, { itemId: item.itemId, label: (command?.trim().split('\n')[0] ?? ev.title ?? 'background task').slice(0, 60), kind: item.kind === 'subagent' ? 'agent' : 'shell', ...(command ? { command } : {}) })
      } else if (ev.type === 'tool.updated') callItems.delete(ev.callId)
      // A moved command that ends with no turn open: its row gets its result, and no turn is opened for it.
      if (ev.type === 'tool.updated' && !turnOpen && movedTasks.has(item.itemId)) emit({ type: 'tool-result', callId: ev.callId, output: ev.detail ?? '', isError: ev.status !== 'completed' })
      else translator.push(ev)
    }
    if (phase === 'completed') {
      toolOutput.delete(item.itemId)
      itemCalls.delete(item.itemId)
      const task = movedTasks.get(item.itemId)
      if (task) {
        movedTasks.delete(item.itemId)
        emitTasks()
        emit({ type: 'background-task', taskId: task.id, description: task.label, status: item.status === 'completed' ? 'completed' : item.status === 'cancelled' ? 'stopped' : 'failed' })
        // Muse answers the result in a turn of its own; one that never comes (the task was stopped) ends the watch.
        endWatchSoon()
      }
    }
  }

  const onDelta = (params: ItemDeltaParams): void => {
    const kind = itemKinds.get(params.itemId)
    const ev = foldDelta(kind, params)
    if (ev) {
      ctx.mark?.('first-content')
      emit({ type: 'phase', phase: null })
      translator.push(ev)
      return
    }
    if (params.field === 'output' || params.field === undefined) {
      toolOutput.set(params.itemId, (toolOutput.get(params.itemId) ?? '') + params.delta)
      // The same piece for a reader of the running call (runOutput.ts): the row gets the whole of it with the result.
      const callId = itemCalls.get(params.itemId)
      if (params.delta && callId) ctx.observeRun?.({ callId, output: params.delta })
    }
  }

  const decide = async (approvalId: string, allow: boolean): Promise<void> => {
    const rec = approvals.get(approvalId)
    if (!rec) return
    rec.allow = allow
    const requirement = rec.request.currentRequirementId
    const key = `${requirement.approvalId}:${requirement.sourceIndex}`
    if (rec.decided.has(key)) return
    rec.decided.add(key)
    const choice = approvalChoice(rec.request, allow)
    if (!choice) {
      console.log(`[muse] ${session.id}: approval ${approvalId} offers no ${allow ? 'approved' : 'denied'} choice; left to the host`)
      return
    }
    try {
      // The deny/abort choice wire carries no text, so a denial reason cannot be sent.
      await command('approval/decide', { sessionId: nativeId, approvalId, choiceId: choice.choiceId, requirementId: requirement })
    } catch (err) {
      if (!(err instanceof MspError && (err.kind === 'approvalAlreadyResolved' || err.kind === 'approvalNotFound'))) {
        emit({ type: 'error', message: `approval could not be decided: ${err instanceof Error ? err.message : String(err)}` })
      }
    }
  }

  const onApprovalRequested = (params: ApprovalRequestParams): void => {
    if (approvals.has(params.approvalId)) return
    approvals.set(params.approvalId, { request: params, decided: new Set() })
    // The app's own tools (the bridge's `app` server) are instruction-gated
    // and visible already; a card for each would stall every spawn and
    // wait, as codex's driver says. Only they skip the person.
    if (params.toolName.startsWith('mcp__app__')) {
      void decide(params.approvalId, true)
      return
    }
    const callId = params.toolCallId || params.itemId
    const input = toolInputOf(params)
    const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(params.toolName) ?? []
    // A call to one of his own servers his switches decide: the relay then answers it, and it is asked once.
    void (server && tool ? own.settle(server, tool, input) : Promise.resolve(false))
      .then((settled) => settled || ctx.requestApproval({ requestId: params.approvalId, toolName: params.toolName, input, title: approvalTitle(params), callId }))
      .then((allow) => decide(params.approvalId, allow))
  }

  const onApprovalUpdated = (params: ApprovalUpdatedParams): void => {
    const rec = approvals.get(params.approvalId)
    if (!rec || rec.allow === undefined) return
    const next = (params as unknown as { currentRequirementId?: ApprovalRequestParams['currentRequirementId'] }).currentRequirementId
    if (!next) return
    rec.request = { ...rec.request, currentRequirementId: next }
    void decide(params.approvalId, rec.allow)
  }

  const onQuestion = (params: UserInputRequestParams): void => {
    if (questions.has(params.userInputId)) return
    const requestId = `muse-${questionStart}-${++questionSeq}`
    questions.set(params.userInputId, { request: params, requestId })
    emit({ type: 'question-request', requestId, questions: questionsOf(params), callId: params.toolCallId || params.itemId })
    emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
  }

  const onTurnCompleted = (params: TurnCompletedParams): void => {
    sawFrame()
    const words = turnError(params)
    if (params.error?.quota) ctx.observeLimit?.('5h', params.error.quota.resetsAtMs)
    if (words) emit({ type: 'error', message: words, ...(params.error?.quota ? { limit: { window: '5h' as const } } : {}) })
    // The turn's tokens ride a usage snapshot; the translator's settle
    // writes the one turn-complete row.
    if (params.usage) emit({ type: 'usage', inputTokens: params.usage.inputTokens, outputTokens: params.usage.outputTokens })
    settle()
  }

  const onUsage = (usage: SubscriptionUsage): void => {
    ctx.observeUsage?.([
      { label: '5h', usedPercent: usage.window.usedPercent, resetsAt: usage.window.resetsAtMs, periodMs: usage.window.windowDurationMins * 60_000 },
      { label: 'Weekly', usedPercent: usage.weekly.usedPercent, resetsAt: usage.weekly.resetsAtMs, periodMs: 7 * 24 * 3_600_000 }
    ])
  }

  conn.onProtocolError((err) => console.log(`[muse] ${session.id}: protocol error: ${err.message}`))
  conn.onNotification((n: Notification) => {
    if (disposed) return
    if (TRACE) console.log(`[muse] ${session.id} ← ${n.method} ${JSON.stringify(n.params ?? {}).slice(0, 160)}`)
    try {
      onNotification(n)
    } catch (err) {
      console.log(`[muse] ${session.id}: ${n.method} handler failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`)
    }
  })
  const onNotification = (n: Notification): void => {
    const params = (n.params ?? {}) as Record<string, unknown>
    const sid = params.sessionId
    if (n.method === 'usage/changed') return onUsage(n.params as unknown as SubscriptionUsage)
    if (typeof sid === 'string' && nativeId && sid !== nativeId) return
    switch (n.method) {
      case 'turn/started':
        // The host's own ack that a turn began, not the model's first word:
        // the first-output watchdog stays armed until an item, a retry
        // notice, an approval or a question lands (a host that opens a turn
        // and then says nothing is the silence it exists for).
        currentTurnId = String(params.turnId)
        // A turn Muse starts by itself (a moved command ended, and its result is the turn's input) is a turn like any other.
        if (!turnOpen) {
          clearWatchSettle()
          turnOpen = true
          translator.beginTurn()
        }
        return
      case 'item/started':
        sawFrame()
        return onItem('started', params.item as Item)
      case 'item/updated':
        return onItem('updated', params.item as Item)
      case 'item/completed':
        return onItem('completed', params.item as Item)
      case 'item/delta':
        sawFrame()
        return onDelta(n.params as unknown as ItemDeltaParams)
      case 'turn/completed':
        return onTurnCompleted(n.params as unknown as TurnCompletedParams)
      case 'turn/modelRetryScheduled': {
        const p = n.params as unknown as TurnModelRetryScheduledParams
        sawFrame()
        emit({ type: 'phase', phase: 'retrying', detail: retryWords(p.attempt, p.maxAttempts, p.retryDelayMs), retry: { attempt: p.attempt, delayMs: p.retryDelayMs, reason: p.httpStatus ? `HTTP ${p.httpStatus}` : p.errorKind } })
        return
      }
      case 'session/contextUsage': {
        const p = n.params as unknown as SessionContextUsageParams
        if (p.usedTokens > 0) emit({ type: 'context', tokens: p.usedTokens, ...(p.windowTokens ? { window: p.windowTokens } : {}) })
        return
      }
      case 'approval/requested':
        sawFrame()
        return onApprovalRequested(n.params as unknown as ApprovalRequestParams)
      case 'approval/updated':
        return onApprovalUpdated(n.params as unknown as ApprovalUpdatedParams)
      case 'approval/resolved':
        approvals.delete(String(params.approvalId))
        return
      case 'userInput/requested':
        sawFrame()
        return onQuestion(n.params as unknown as UserInputRequestParams)
      case 'userInput/settled':
        questions.delete(String(params.userInputId))
        return
      default:
        return
    }
  }
  conn.onServerRequest(async (req: Request) => {
    if (req.method === 'approval/request') onApprovalRequested(req.params as unknown as ApprovalRequestParams)
    else if (req.method === 'userInput/request') onQuestion(req.params as unknown as UserInputRequestParams)
    else throw new MspError({ code: -32601, message: `method not found: ${req.method}`, data: { kind: 'methodNotFound', retryable: false } })
    return {}
  })

  // ── the session ─────────────────────────────────────────────────
  /** A session call; a server of his whose name Muse has after all (a plugin's) costs the thread his servers, not its start. */
  const openWith = async (method: string, params: () => object): Promise<Record<string, unknown>> => {
    try {
      return await command(method, params() as Record<string, unknown>)
    } catch (err) {
      if (!facts.own?.length || !serverNameTaken(err)) throw err
      console.log(`[muse] ${session.id}: a server of his has a name Muse already uses; starting without his`)
      own.close()
      facts.own = []
      return command(method, params() as Record<string, unknown>)
    }
  }
  const open = async (): Promise<void> => {
    if (session.nativeId) {
      const resumed = session.nativeId
      try {
        const res = (await openWith('session/resume', () => sessionResumeParams(resumed, facts))) as unknown as SessionResumeResult
        nativeId = res.session.sessionId
        // A question or approval still open from before the restart comes
        // back as a server request right after this answer; the handlers
        // above take it.
        return
      } catch (err) {
        if (err instanceof MspError && err.kind === 'sessionNotFound') {
          console.log(`[muse] ${session.id}: session ${session.nativeId} not found on this host; starting fresh`)
          ctx.nativeSessionLost?.()
        } else if (err instanceof MspError && err.kind === 'sessionInUse') {
          throw new Error('Muse Code session in use by another client')
        } else throw err
      }
    }
    const res = (await openWith('session/start', () => sessionStartParams(facts))) as unknown as SessionStartResult
    nativeId = res.session.sessionId
    ctx.setNativeId(nativeId)
  }
  const mcpStartedAt = performance.now()
  try {
    await open()
    // MSP acknowledges the configured session but does not report individual server startup.
    ctx.mcpTiming?.({ ms: performance.now() - mcpStartedAt, source: 'muse-session' })
    serving = true
    if (!host.alive()) closeTools()
  } catch (err) {
    closeTools()
    await host.close()
    throw err
  }
  emit({ type: 'phase', phase: null })

  return {
    confirmsSteers: true,
    // A host line into the live turn alone (`turn/steer`, no steer id to
    // stamp); no turn or a refusal answers false and the registry holds it.
    async whisper(text: string): Promise<boolean> {
      if (disposed || !host?.alive() || !turnOpen || !currentTurnId) return false
      try {
        await command('turn/steer', { sessionId: nativeId, expectedTurnId: currentTurnId, input: [{ type: 'text', text }] })
        return true
      } catch {
        return false
      }
    },
    watched: () => watchedRetry,
    async send(text: string, attachments: Attachment[] = [], opts: SendOpts = {}): Promise<void> {
      if (disposed || !host?.alive()) throw new Error('muse serve is gone')
      // A /skill in the message is a pointer to the skill Muse lists itself (slash.ts).
      // The standing rule, owed since a compaction or a resume (`ruleOwed`): ahead of this message, and paid once Muse took it.
      const owed = ruleOwed
      const said = opts.literal ? text : await expandSlashRefs('muse', session.cwd, text)
      // Never ahead of a command, which Muse reads by its first character: the next message carries them.
      const notes = notesOwed && !opts.literal && !said.startsWith('/') ? notesWordsOf(session) : null
      const noted = notes ? `<thread-instructions>\n${notes}\n</thread-instructions>\n\n${said}` : said
      const input = await turnInput(owed ? museWithStandingRule(noted) : noted, attachments)
      // A host send asks once more at the point of handing off: his Stop during the skill lookup wins, and nothing is opened.
      if (opts.still && !opts.still()) throw new SendStoodDown()
      const effort = reasoningEffortOf(session.reasoning)
      if (turnOpen && currentTurnId && opts.steerId) {
        const commandId = conn.mintCommandId()
        steers.set(commandId, opts.steerId)
        try {
          await command('turn/steer', { sessionId: nativeId, expectedTurnId: currentTurnId, input, ...(effort ? { reasoningEffort: effort } : {}) }, commandId)
          if (owed) ruleOwed = false
          if (notes) notesOwed = false
        } catch (err) {
          steers.delete(commandId)
          // A board order is handed over again only on Muse's own refusal (an MSP error): a connection that closed under
          // the steer may have taken it.
          if (opts.order && !(err instanceof MspError)) throw new SteerUncertain(err instanceof Error ? err.message : String(err))
          throw err
        }
        return
      }
      if (turnOpen) throw new Error('Muse Code is still running a turn')
      turnOpen = true
      translator.beginTurn()
      emit({ type: 'phase', phase: 'waiting-provider' })
      // The send that opens the turn arms the first-output timer, and the timer keeps that send's record alone.
      watchedRetry = opts.retry
      armWatchdog()
      try {
        const ack = (await command('turn/start', { sessionId: nativeId, input, ifBusy: 'queue', ...(effort ? { reasoningEffort: effort } : {}) })) as unknown as TurnStartResult
        currentTurnId = ack.turnId
        if (owed) ruleOwed = false
        if (notes) notesOwed = false
        ctx.mark?.('delivered')
      } catch (err) {
        settle()
        // A board order is handed over again only on Muse's own refusal: a start whose reply was lost may have been taken.
        if (opts.order && !(err instanceof MspError)) throw new SteerUncertain(err instanceof Error ? err.message : String(err))
        throw err
      }
    },
    interrupt(): void {
      if (!nativeId) return
      void command('turn/cancel', { sessionId: nativeId, ...(currentTurnId ? { turnId: currentTurnId } : {}) }).catch(() => undefined)
    },
    approve(requestId: string, allow: boolean, _reason?: string): boolean {
      // The registry answered through requestApproval's promise; this is
      // the stale path (a request from a previous process of this harness).
      return approvals.has(requestId) && allow === approvals.get(requestId)?.allow
    },
    answer(requestId: string, answers: string[][] | null): boolean {
      const entry = [...questions.entries()].find(([, q]) => q.requestId === requestId)
      if (!entry) return false
      const [userInputId, q] = entry
      questions.delete(userInputId)
      emit({ type: 'question-resolved', requestId, answers })
      emit({ type: 'status', status: 'running' })
      const call = answers
        ? command('userInput/answer', { sessionId: nativeId, userInputId, answers: answersOf(q.request, answers) })
        : command('userInput/cancel', { sessionId: nativeId, userInputId })
      void call.catch((err) => emit({ type: 'error', message: `the answer could not be delivered: ${err instanceof Error ? err.message : String(err)}` }))
      return true
    },
    async compact(): Promise<void> {
      await command('session/compact', { sessionId: nativeId })
    },
    async stopTask(taskId: string): Promise<void> {
      await command('task/stop', { sessionId: nativeId, taskId })
    },
    // A running shell command or subagent to the background (`task/background`:
    // the tool row's item id is the task id). Muse tells its own model the
    // task went to the background and starts a turn with its result when it
    // ends; here the task is listed and holds the thread in watching until
    // then. A refusal (the task ended, or is none) answers false.
    async backgroundCall(callId: string): Promise<boolean> {
      const call = callItems.get(callId)
      // A task already moved stays as it is: asking again would only take it off the list.
      if (disposed || !host?.alive() || !call || movedTasks.has(call.itemId)) return false
      // Held before the request: a turn that settles ahead of the ack still ends in watching.
      movedTasks.set(call.itemId, { id: call.itemId, label: call.label, kind: call.kind, startedAt: Date.now(), ...(call.command ? { command: call.command } : {}), callId })
      try {
        await command('task/background', { sessionId: nativeId, taskId: call.itemId })
      } catch {
        movedTasks.delete(call.itemId)
        endWatchSoon()
        return false
      }
      // It ended while the request was out (its completion took it off the list): nothing is left to watch.
      if (!movedTasks.has(call.itemId)) return false
      emitTasks()
      return true
    },
    alive: () => !!host?.alive(),
    quiet: () => !turnOpen && movedTasks.size === 0,
    pid: () => host?.pid ?? null,
    async dispose(): Promise<void> {
      disposed = true
      closeTools()
      clearWatchdog()
      clearWatchSettle()
      await host?.close()
      // The CLI rotates the access token in place on some calls: a copy
      // that moved on goes back to the vault.
      recaptureMuseDir(ctx.route?.account ?? null)
    }
  }
}

function toolInputOf(params: ApprovalRequestParams): unknown {
  if (params.subject.command) return { command: params.subject.command }
  try {
    return JSON.parse(params.rawArgs)
  } catch {
    return { args: params.rawArgs }
  }
}
