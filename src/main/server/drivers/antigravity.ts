import { existsSync, realpathSync } from 'node:fs'
import { environmentId } from 'aliax-core/config'
import { join, sep } from 'node:path'
import type { Attachment, SessionMeta } from '@shared/events'
import { fencedSession } from '@shared/work/ids'
import { version as appVersion } from '../../../../package.json'
import { AGY_APP_DATA, agyAcpArgs, agyEnv, agySkillsFor, antigravityWorkBase, profileDir, profileSlots } from '../antigravityProfiles'
import { agyProfileViews } from '../antigravityUsage'
import { agyWorkBreach, agyWorkDirs, watchAgyWork, type AgyWorkDirs } from '../antigravityWork'
import { guardInstanceEnv, THREAD_MARK } from '../processGuard'
import { expandSlashRefs } from '../slash'
import { systemPromptMechanics } from '../threads'
import { harnessDeniedOf } from '../work/narrowing'
import { harnessEnv, resolveAgyBinary } from './binaries'
import { AgySessionLost, startAgyEngine, type AgyEngine, type AgyTurnEnd } from './harness/antigravityEngine'
import { sessionLogPath } from './harness/antigravityOutcome'
import { AGY_SIGNED_OUT, agyToolName, editsAllow, optionFor, promptBlocks, type AgyPermission } from './harness/antigravityProtocol'
import { startAppTools, type AgyAppTools } from './harness/antigravityTools'
import { withReset } from './harness/antigravityWords'
import { createTranslator } from './harness/toAgentEvent'
import type { HarnessEvent } from './harness/types'
import { SendRefused, SendStoodDown, type DriverCtx, type DriverHandle, type HarnessDriver, type SendOpts } from './types'

/**
 * HarnessDriver for Google's Antigravity CLI: one unmodified `agy acp` per
 * thread, spoken to over ACP on its stdin and stdout
 * (harness/antigravityEngine.ts is the wire, harness/antigravityProtocol.ts
 * the pure mapping, docs/agents/antigravity.md the account of it). agy does
 * everything that touches Google. This file holds no Google token, opens no
 * token file, calls no Google endpoint, and takes no gateway lane: the child
 * makes its own calls under the sign-in in its own profile folder.
 *
 *   start      `agy acp --gemini-dir <profile> --app-data-dir antigravity-acp`
 *              in the thread's folder, below the server; `initialize` as
 *              `docket`; the thread's session taken up by its native id
 *              (`session/resume`, else `session/load`), or a new one. A
 *              session agy has no record of is lost: the registry forgets
 *              the id and starts fresh with the thread's own transcript.
 *   send       the model and thinking level (`session/set_config_option`),
 *              then `session/prompt`: images inline, text files embedded,
 *              the rest as links. A send into an open turn is the steer.
 *   interrupt  `session/cancel`.
 *   compact    agy's own `/compact`, as a turn.
 *   approvals  `session/request_permission` → ctx.requestApproval → the
 *              option agy offered for Allow or Deny. agy refuses the `yolo`
 *              and `auto_edit` modes, so its session always asks and the
 *              thread's access is answered here: Full access and Away by the
 *              registry inside requestApproval (@shared/away `decideAsk`, as
 *              for every provider), Auto-accept edits for what touches
 *              files, Supervised for nothing.
 *   questions  agy's own questions come through the same method, with
 *              choices that are answers: a question card, never an approval.
 *   app tools  the app bridge in its HTTP mode, one per thread on loopback
 *              (harness/antigravityTools.ts), given in `mcpServers` on new,
 *              resume and load; it ends with agy. A Work thread's carries
 *              its Work tools (the bridge's `app.workTools`).
 *   Work       a Work thread (or a code thread a Work thread started) runs
 *              fenced (antigravityWork.ts): its own config dir and an empty
 *              root, put back before every start, checked once the session
 *              opens and watched while it runs; a breach stops it.
 */
export const antigravityDriver: HarnessDriver = { id: 'antigravity', start }

/**
 * What is appended to agy's own system prompt for a thread
 * (`_meta.antigravity.systemPrompt.append`, sent only where agy advertises
 * it, on new, resume and load): the standing mechanics claude reads in its
 * own (threads.ts `systemPromptMechanics`), held to PROMPT_BUDGET's
 * `antigravity.*` rows. An agy that does not advertise it reads the same
 * words ahead of its first prompt after each start.
 */
export function antigravitySystemPrompt(session: SessionMeta): string | null {
  return systemPromptMechanics(session)
}

/**
 * The profile folder a thread's agy runs in: the routed account's, by its
 * slot (an Aliax row is `<slot>@<host>`; the folder is the slot's, as the
 * sign-in made it); with no route yet, the first profile on this computer.
 * None at all means nobody has signed in here.
 */
/** The agy profile slot of an Antigravity row's name (`<slot>@<host>`). */
export const agySlotOf = (account: string): string => account.replace(/@env_[^@]*$/, '')

export function antigravityProfile(route: DriverCtx['route']): string {
  const slot = (route && agySlotOf(route.account)) || profileSlots()[0]
  if (!slot) throw new Error(`${AGY_SIGNED_OUT}: no Google account has a profile here`)
  return profileDir(slot)
}

/** The row's words for a session agy has no record of; the registry then replays the thread's transcript into a fresh one. */
export const AGY_SESSION_LOST = "this computer's Antigravity profile has no record of the thread's session; a fresh one starts with the thread's own history as context"

/** The row's words when the session is in another Google account's profile here: his pick (or failover) moved the thread, and nothing was lost. */
export const agyMovedWords = (label: string | null): string => `Moved to ${label ?? 'another Google account'}; it goes on from this thread's history.`

/**
 * Whether a session agy has no record of in this profile is another
 * profile's on this computer: its log sits under that profile's app data
 * (the one file name of agy's this checks for, never opened). A thread that
 * came from another computer, or whose session agy purged, is in none.
 */
export function agySessionElsewhere(nativeId: string, profile: string): boolean {
  return profileSlots().some((slot) => {
    const dir = profileDir(slot)
    const log = dir !== profile ? sessionLogPath(join(dir, AGY_APP_DATA), nativeId) : null
    return !!log && existsSync(log)
  })
}

/** The name he gave the Google account a thread runs on (its Aliax row's nickname), else null. */
function agyAccountLabel(account: string | undefined): string | null {
  if (!account) return null
  try {
    return agyProfileViews(environmentId()).find((p) => p.name === account)?.nickname ?? null
  } catch {
    return null
  }
}

/** A narrowed Work thread (a mail chat) may not run on agy: its built-in tools cannot be taken away one by one. */
export function agyNarrowRefusal(denied: readonly string[]): string | null {
  return denied.length ? `refused: Antigravity cannot be kept from ${denied.join(', ')}, which this thread may not use. Start it on Claude.` : null
}

/** The row's words when a Work thread's fence no longer holds. */
export const agyFenceWords = (why: string): string => `Antigravity stopped: this Work thread's fence broke (${why}). Your next message starts it again inside the fence.`

/** A reply agy began by itself, silent this long with nothing running, is over. */
export const OWN_REPLY_QUIET_MS = 2 * 60_000
const TOOL_ENDED = new Set(['completed', 'failed', 'cancelled', 'canceled'])

/** A tool's name where ACP gives only a kind, for the approval card and the host's rules. */
const KIND_NAMES: Record<string, string> = { execute: 'Bash', edit: 'Edit', read: 'Read', search: 'Grep', fetch: 'WebFetch', delete: 'Delete', move: 'Move', think: 'Think' }

/** The bridge's door to an add-on's own tools (scripts/app-mcp-bridge.mjs). */
const ADDON_CALL = 'addon_call'

const realOrNull = (path: string): string | null => {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/**
 * An ask the app's own tools make, allowed with no card as Claude's
 * `allowedTools` allows APP_TOOLS and Work's tools: a call to one of the `app`
 * server's own tools (agy's lazy loader makes it an `execute` call), and agy's
 * read of a tool's schema file under the profile's `antigravity-acp/mcp/`, by
 * its real path. An add-on's tool behind `app` (`addon_call`, or a name
 * `<addon>__<tool>`) still asks, as an add-on's tool does on Claude. What the
 * app's tools do is held by their own checks (the outbox, `bridgeCallRefusal`,
 * Work's hold, the cards they raise themselves).
 */
export function appToolAsk(ask: Pick<AgyPermission, 'kind' | 'input'>, profile: string): boolean {
  const { input } = ask
  const tool = typeof input.ToolName === 'string' ? input.ToolName : ''
  if (input.ServerName === 'app') return !!tool && tool !== ADDON_CALL && !tool.includes('__')
  if ((ask.kind ?? '').toLowerCase() !== 'read') return false
  const path = [input.Path, input.file_path, input.path].find((p): p is string => typeof p === 'string')
  if (!path?.endsWith('.json')) return false
  const schemas = realOrNull(join(profile, AGY_APP_DATA, 'mcp'))
  const file = realOrNull(path)
  return !!schemas && !!file && file.startsWith(schemas + sep)
}

async function start(ctx: DriverCtx): Promise<DriverHandle> {
  const { session, emit } = ctx
  const translator = createTranslator(ctx, { toolName: agyToolName })
  const binary = await resolveAgyBinary()
  const profile = antigravityProfile(ctx.route)
  // A Work thread, or a code thread a Work thread started, runs inside the fence (antigravityWork.ts).
  const work = fencedSession(session)
  const narrowRefusal = work ? agyNarrowRefusal(harnessDeniedOf(session.id)) : null
  if (narrowRefusal) throw new Error(narrowRefusal)
  const fence: AgyWorkDirs | null = work ? agyWorkDirs(antigravityWorkBase(), session.id, profile, agySkillsFor(session)) : null
  const home = fence?.geminiDir ?? profile
  /** Set when the fence broke: the turn has been ended in these words, and agy's own end of it says nothing more. */
  let breached: string | null = null
  let unwatch: (() => void) | null = null

  let disposed = false
  let engine: AgyEngine | null = null
  /** A turn is open here: a prompt of ours, or a reply agy started by itself (a background command of its own ended). */
  let turnOpen = false
  let ownReply = false
  let firstFrame = false
  /** The turn in flight is agy's `/compact`: its end is the compaction's. */
  let compacting: { before: number | null; startedAt: number } | null = null
  /** Withdraws the turn's open approval cards when it is stopped or ends. */
  let cards = new AbortController()
  const questions = new Map<string, { ask: AgyPermission; resolve: (optionId: string | null) => void }>()
  let questionSeq = 0
  let ownReplyEnd: NodeJS.Timeout | null = null

  const sawFrame = (): void => {
    if (firstFrame) return
    firstFrame = true
    ctx.mark?.('first-message')
  }

  const dismissQuestions = (): void => {
    for (const [requestId, q] of [...questions]) {
      questions.delete(requestId)
      emit({ type: 'question-resolved', requestId, answers: null })
      q.resolve(null)
    }
  }

  const settle = (): void => {
    if (!turnOpen) return
    turnOpen = false
    ownReply = false
    compacting = null
    if (ownReplyEnd) clearTimeout(ownReplyEnd)
    ownReplyEnd = null
    cards.abort()
    cards = new AbortController()
    dismissQuestions()
    emit({ type: 'phase', phase: null })
    translator.settleTurn()
  }

  /** A reply agy began by itself ends at its usage reading; one that sends none ends after this long with nothing said and nothing running. */
  const armOwnReplyEnd = (): void => {
    if (ownReplyEnd) clearTimeout(ownReplyEnd)
    ownReplyEnd = setTimeout(() => {
      ownReplyEnd = null
      if (disposed || !ownReply || !engine || engine.turnOpen()) return
      if (engine.state.openTools.size > 0) armOwnReplyEnd()
      else settle()
    }, OWN_REPLY_QUIET_MS)
    ownReplyEnd.unref?.()
  }

  const onUpdate = (events: HarnessEvent[], replyEnded: boolean): void => {
    if (disposed) return
    /** A call of the open turn ended and nothing came after it: the model has the floor again. */
    let backToModel = false
    for (const ev of events) {
      sawFrame()
      const content = ev.type === 'message.delta' || ev.type === 'reasoning.delta' || ev.type === 'tool.started' || ev.type === 'plan'
      if (!turnOpen) {
        // No prompt of ours is open. A call from an earlier turn that ends now (a command agy kept running) only gets
        // its result; anything agy says or starts is a reply of its own, a turn like any other.
        if (ev.type === 'tool.updated') {
          if (ev.status && TOOL_ENDED.has(ev.status)) emit({ type: 'tool-result', callId: ev.callId, output: ev.detail ?? '', isError: ev.status !== 'completed' })
          continue
        }
        if (content) {
          turnOpen = true
          ownReply = true
          translator.beginTurn()
        }
      }
      if (content && ev.type !== 'plan') {
        ctx.mark?.('first-content')
        emit({ type: 'phase', phase: null })
      }
      if (content) backToModel = false
      else if (ev.type === 'tool.updated' && ev.status && TOOL_ENDED.has(ev.status)) backToModel = true
      translator.push(ev)
    }
    if (ownReply) armOwnReplyEnd()
    // A model step on agy takes seconds and short turns send no thought: with its last call ended and the turn still
    // open, the thread waits on the model again, as before its first output, until the next thing it says or starts.
    if (backToModel && !replyEnded && turnOpen && !compacting && engine && engine.state.openTools.size === 0 && (engine.turnOpen() || ownReply)) emit({ type: 'phase', phase: 'waiting-provider' })
    if (!replyEnded) return
    translator.push({ type: 'reasoning.completed' })
    translator.push({ type: 'message.completed' })
    // agy ends each reply with a usage reading; a reply of its own has no prompt answer to end it.
    if (ownReply && engine && !engine.turnOpen() && engine.state.openTools.size === 0) settle()
  }

  const onQuestion = (ask: AgyPermission): Promise<string | null> =>
    new Promise((resolve) => {
      const requestId = `agy-q${++questionSeq}`
      questions.set(requestId, { ask, resolve })
      emit({ type: 'question-request', requestId, questions: [{ question: ask.title ?? 'Choose an option.', multiSelect: false, allowFreeform: false, options: ask.options.map((o) => ({ label: o.name })) }], ...(ask.callId ? { callId: ask.callId } : {}) })
      emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
    })

  const onPermission = async (ask: AgyPermission): Promise<string | null> => {
    if (disposed) return null
    sawFrame()
    // A subagent of agy's own (refused at its start by Docket's hook, antigravityProfiles.ts): it gets no card, no row and no say.
    if (ask.subagent) return optionFor(false, ask.options)
    if (ask.question) return onQuestion(ask)
    if (editsAllow(session.permission, ask.kind)) return optionFor(true, ask.options)
    if (appToolAsk(ask, profile)) return optionFor(true, ask.options)
    const toolName = agyToolName(ask) ?? KIND_NAMES[(ask.kind ?? '').toLowerCase()] ?? 'tool'
    // Away and Full access are decided in there, by the rules every provider follows; otherwise it is his card.
    const allow = await ctx.requestApproval({ toolName, input: ask.input, ...(ask.title ? { title: ask.title } : {}), ...(ask.callId ? { callId: ask.callId } : {}), signal: cards.signal })
    return optionFor(allow, ask.options)
  }

  const onTurnEnd = (end: AgyTurnEnd): void => {
    if (disposed || breached) return
    sawFrame()
    if (end.usage) emit({ type: 'usage', inputTokens: end.usage.inputTokens, outputTokens: end.usage.outputTokens })
    const squeeze = compacting
    const failure = end.failure
    if (squeeze) {
      const after = engine?.state.contextTokens ?? null
      emit({
        type: 'compaction',
        phase: failure || end.cancelled ? 'failed' : 'done',
        ...(squeeze.before !== null ? { preTokens: squeeze.before } : {}),
        ...(!failure && after !== null ? { postTokens: after } : {}),
        durationMs: Date.now() - squeeze.startedAt,
        ...(failure ? { error: failure.message } : {})
      })
    }
    if (failure?.kind === 'limit') {
      // The account is refused until then: routing keeps it out, and the card says when (failureKind.ts reads the words).
      if (failure.window !== 'transient' && failure.resetsAt !== null) ctx.observeLimit?.(failure.window, failure.resetsAt)
      emit({ type: 'error', message: withReset(failure.message, failure.resetsAt), limit: { window: failure.window } })
    } else if (failure) emit({ type: 'error', message: failure.message, ...(failure.kind === 'capacity' ? { limit: { window: 'transient' as const } } : {}) })
    settle()
  }

  // ── boot ────────────────────────────────────────────────────────
  emit({ type: 'phase', phase: 'cli-starting' })
  ctx.mark?.('handle', 'cold')
  let tools: AgyAppTools | null = null
  try {
    tools = await startAppTools(session.id)
    engine = await startAgyEngine({
      threadId: session.id,
      cwd: fence?.root ?? session.cwd,
      binary: binary.path,
      args: agyAcpArgs(home),
      // The login PATH and none of this server's build variables, the guard's marks, then the profile's own scrubbed environment.
      env: agyEnv(home, { ...(await harnessEnv()), ...guardInstanceEnv(), [THREAD_MARK]: session.id }),
      appVersion,
      nativeId: session.nativeId ?? null,
      session: { mcpServers: tools?.servers ?? [], systemPromptAppend: antigravitySystemPrompt(session) },
      appDataDir: join(profile, AGY_APP_DATA),
      onUpdate,
      onPermission,
      onExit: (words, inTurn) => {
        // The app's tools end with agy: a new child gets a new endpoint.
        tools?.close()
        unwatch?.()
        // A prompt in flight ends with these words as its failure (onTurnEnd).
        if (disposed || inTurn || breached) return
        if (turnOpen) {
          emit({ type: 'error', message: words })
          settle()
          return
        }
        // Between turns only the handle is gone. agy's own last lines stay out of the log.
        console.log(`[agy] ${session.id}: agy exited between turns`)
        ctx.harnessGone?.()
      },
      onPhase: (phase) => {
        if (phase !== 'initialized') return
        ctx.mark?.('init')
        emit({ type: 'phase', phase: 'initializing' })
      }
    })
  } catch (err) {
    tools?.close()
    emit({ type: 'phase', phase: null })
    if (!(err instanceof AgySessionLost)) throw err
    const moved = !!session.nativeId && agySessionElsewhere(session.nativeId, profile)
    ctx.nativeSessionLost?.()
    throw new Error(moved ? agyMovedWords(agyAccountLabel(ctx.route?.account)) : AGY_SESSION_LOST)
  }
  if (fence) {
    // What agy read at its start is what the dirs hold now: anything planted in the start's race shows here.
    const why = agyWorkBreach(fence)
    if (why) {
      await engine.close()
      tools?.close()
      emit({ type: 'phase', phase: null })
      throw new Error(agyFenceWords(why))
    }
  }
  if (engine.opened === 'new') {
    session.nativeId = engine.nativeId
    ctx.setNativeId(engine.nativeId)
  }
  emit({ type: 'phase', phase: null })
  const live = engine
  if (fence)
    unwatch = watchAgyWork(fence, (why) => {
      if (disposed || breached) return
      breached = agyFenceWords(why)
      console.error(`[agy] ${session.id}: the Work fence broke: ${why}`)
      if (turnOpen) {
        emit({ type: 'error', message: breached })
        settle()
      }
      void live.close().then(() => ctx.harnessGone?.())
    })
  // An agy with no system-prompt append reads the mechanics with its first prompt instead.
  let unread = live.handshake.systemPromptAppend ? null : antigravitySystemPrompt(session)

  /** Opens a turn with these blocks; `squeeze` marks it agy's `/compact`. */
  const openTurn = async (text: string, attachments: Attachment[], squeeze: boolean, still?: () => boolean): Promise<void> => {
    // The setup first: the model, the skills, the prompt's blocks. The turn opens only once the prompt goes.
    let blocks: Awaited<ReturnType<typeof promptBlocks>> | null = null
    let failed: unknown = null
    try {
      await live.select(session.model ?? '', session.reasoning)
      // A /skill in the message is a pointer to the skill agy lists itself (slash.ts).
      const asked = squeeze ? text : await expandSlashRefs('antigravity', session.cwd, text)
      const said = unread && !squeeze ? `<thread-instructions>\n${unread}\n</thread-instructions>\n\n${asked}` : asked
      blocks = await promptBlocks(said, attachments, live.handshake)
    } catch (err) {
      failed = err
    }
    // agy died under the setup: its exit has told the registry the harness is gone.
    if (disposed || (failed !== null && !live.alive())) {
      // A host send returns unsent to its owner, who keeps what it owes; nothing reached agy.
      // The registry may have put the handle down already at agy's exit (`harnessGone`): the send is unsent all the same.
      if (still) throw new Error('harness gone: agy exited during its setup')
      return
    }
    // A host send's setup that failed before its last check rejects, with no turn opened: its owner settles it.
    if (failed !== null && still) throw new SendRefused(failed instanceof Error ? failed.message : String(failed))
    // A host send's last check, once, right before session/prompt: his Pause or Stop since wins, the turn never
    // opens, nothing says running, and the thread's instructions wait for the next prompt.
    if (failed === null && still && !still()) throw new SendStoodDown()
    // A reply agy began by itself during the setup ends here: this prompt opens the next turn.
    if (turnOpen) settle()
    turnOpen = true
    firstFrame = false
    translator.beginTurn()
    emit({ type: 'phase', phase: 'waiting-provider' })
    if (failed !== null || !blocks) {
      emit({ type: 'error', message: failed instanceof Error ? failed.message : String(failed) })
      settle()
      return
    }
    if (!squeeze) unread = null
    if (squeeze) {
      compacting = { before: live.state.contextTokens, startedAt: Date.now() }
      emit({ type: 'compaction', phase: 'start', trigger: 'manual' })
    }
    void live.prompt(blocks).then(onTurnEnd)
  }

  /** Whether this session can run `/compact`: yes unless it has said what it offers and that is not among it. */
  const compacts = (): boolean => live.state.commands.size === 0 || live.state.commands.has('compact')

  return {
    async send(text: string, attachments: Attachment[] = [], opts: SendOpts = {}): Promise<void> {
      if (disposed || !live.alive()) throw new Error('agy is gone')
      if (live.turnOpen()) {
        // A prompt sent mid-turn is the steer (agy 1.5.0 and later): the turn goes on under it.
        if (!opts.steerId) throw new Error('Antigravity is still running a turn')
        if (live.steer(await promptBlocks(text, attachments, live.handshake))) return
      }
      // A steer that found no prompt open is a turn of its own.
      if (opts.steerId) opts.notInTurn?.()
      // A reply agy began by itself is still streaming: this message opens the next turn.
      if (turnOpen) settle()
      await openTurn(text, attachments, /^\/compact(?:\s|$)/.test(text.trim()) && compacts(), opts.still)
    },
    interrupt(): void {
      cards.abort()
      dismissQuestions()
      void live.cancel()
      // A reply agy began by itself has no prompt whose answer would end it.
      if (ownReply) settle()
    },
    answer(requestId: string, answers: string[][] | null): boolean {
      const q = questions.get(requestId)
      if (!q) return false
      questions.delete(requestId)
      emit({ type: 'question-resolved', requestId, answers })
      emit({ type: 'status', status: 'running' })
      const label = answers?.[0]?.[0]
      q.resolve(q.ask.options.find((o) => o.name === label)?.optionId ?? null)
      return true
    },
    async compact(): Promise<void> {
      if (disposed || !live.alive()) throw new Error('agy is gone')
      if (!compacts()) throw new Error('this agy offers no /compact for the session')
      if (live.turnOpen() || turnOpen) throw new Error('Antigravity is still running a turn')
      await openTurn('/compact', [], true)
    },
    alive: () => live.alive(),
    pid: () => live.pid(),
    async dispose(): Promise<void> {
      disposed = true
      if (ownReplyEnd) clearTimeout(ownReplyEnd)
      cards.abort()
      unwatch?.()
      await live.close()
      tools?.close()
    }
  }
}
