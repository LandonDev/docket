import { childPid, killChild, spawnChild, watchChild } from './child'
import { errorStepAfter, lastStepIndex, sessionLogPath } from './antigravityOutcome'
import {
  AGY_AUTH_METHOD,
  AGY_SIGNED_OUT,
  CANCELLED,
  asRecord,
  configOptionsOf,
  eventsOfUpdate,
  initializeParams,
  isSessionLost,
  isSignInLink,
  isSignedOut,
  modelOption,
  modelRefusal,
  newUpdateState,
  permissionOf,
  promptUsage,
  readHandshake,
  redact,
  selected,
  sessionParams,
  thoughtOption,
  turnFailure,
  type AgyBlock,
  type AgyHandshake,
  type AgyPermission,
  type AgySessionInput,
  type AgyTurnFailure,
  type AgyUpdateState
} from './antigravityProtocol'
import { JsonRpcClient, JsonRpcError, type JsonRpcId } from './jsonRpc'
import type { HarnessEvent } from './types'

/**
 * One `agy acp` child and its one ACP session: the wire under
 * drivers/antigravity.ts. Google's unmodified binary does everything that
 * touches Google; this speaks newline JSON-RPC to its stdin and stdout and
 * nothing else. It opens no file of agy's but the session's own step log
 * (antigravityOutcome.ts), calls no Google endpoint, and keeps no credential.
 *
 *   start    spawn → `initialize` (a protocol no fixture covers is refused) →
 *            `authenticate` with the Google sign-in the profile holds, as T3
 *            Code does before any session call; agy can open no browser for
 *            it (see `noBrowser`), and what it answers is not judged →
 *            the session: `session/resume` of the thread's id, else
 *            `session/load` with its replay muted; with no id, `session/new`.
 *            `-32000` "Authentication required" on the session call is the
 *            one sign of a signed-out profile. An id agy refuses both ways is
 *            a lost session (`AgySessionLost`): no new one is made here, the
 *            registry starts over without the id.
 *   prompt   `session/prompt`; the turn ends when its answer comes. A second
 *            prompt sent meanwhile is the steer: agy answers the running one
 *            `end_turn` and carries the turn on under the new one, so the
 *            turn ends when no prompt is open.
 *   cancel   `session/cancel`, every open ask answered `cancelled`; agy then
 *            answers the prompt `cancelled`. One that does not within the
 *            grace is put down with its process.
 */

/** TEMP_CODE_AGY_TRACE=1 logs one line per frame each way: the method and the id, never a body. */
const TRACE = process.env.TEMP_CODE_AGY_TRACE === '1'

const INIT_TIMEOUT_MS = 20_000
const AUTH_TIMEOUT_MS = 15_000
const SESSION_TIMEOUT_MS = 60_000
const CONTROL_TIMEOUT_MS = 15_000
/** How long a cancelled prompt may take to answer before its process is put down. */
export const CANCEL_GRACE_MS = 10_000
/** A prompt open this long with nothing from agy, no ask waiting and no tool running, is lost (T3's 15 minutes). */
export const QUIET_MS = 15 * 60_000
/** The option id an old-style model list goes by here; its changes go out as `session/set_model`. */
const LEGACY_MODEL = 'models'
export const AGY_QUIET = 'Antigravity sent nothing for 15 minutes with a turn open: the harness was lost'

/**
 * agy opens a browser for `authenticate` when it believes one can be reached,
 * and answers `-32603 "No browser is available here…"` when it believes it
 * runs over SSH (proven on 1.5.26, with a display set). A thread start must
 * never begin a Google sign-in, so every child of ours runs "over SSH". This
 * is also what keeps its sign-in in a file per profile on a Mac
 * (antigravityProfiles.ts sets it there for that reason).
 */
export const NO_BROWSER_SSH = '127.0.0.1 0 127.0.0.1 0'
export const noBrowser = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...env, SSH_CONNECTION: env.SSH_CONNECTION || NO_BROWSER_SSH })

/** agy answered, and has no record of the session it was asked to take up (another host's, another account's profile, a purged store). */
export class AgySessionLost extends Error {
  constructor(readonly nativeId: string) {
    super(`agy has no record of session ${nativeId}`)
    this.name = 'AgySessionLost'
  }
}

export interface AgyEngineInput {
  /** The thread: the key its child goes by (harness/child.ts). */
  threadId: string
  cwd: string
  binary: string
  args: string[]
  env: NodeJS.ProcessEnv
  appVersion: string
  /** The session to take up again; null starts a new one. */
  nativeId: string | null
  /** The session's MCP servers and system-prompt append, sent on new, resume and load alike. */
  session: Omit<AgySessionInput, 'cwd'>
  /** agy's app-data folder under the thread's profile, where its session logs live; absent, no log is read. */
  appDataDir?: string | null
  onUpdate: (events: HarnessEvent[], replyEnded: boolean) => void
  /** An ask of agy's: resolves to the option to select, or null to answer `cancelled`. */
  onPermission: (ask: AgyPermission) => Promise<string | null>
  /** The process ended by itself. `inTurn`: a prompt was open, and its end carries the failure. */
  onExit: (words: string, inTurn: boolean) => void
  onPhase?: (phase: 'spawned' | 'initialized') => void
}

export interface AgyTurnEnd {
  /** The last prompt's `stopReason`; absent when it was refused or the process ended. */
  stopReason?: string
  cancelled: boolean
  failure: AgyTurnFailure | null
  usage: { inputTokens: number; outputTokens: number } | null
}

export interface AgyEngine {
  handshake: AgyHandshake
  /** The ACP session id: the thread's native id. */
  nativeId: string
  /** How the session came to be: taken up without replay, loaded with its replay muted, or new. */
  opened: 'resumed' | 'loaded' | 'new'
  /** What the session has said of itself: its config options (the model list), its commands, its open tools. */
  state: AgyUpdateState
  /** The model and thinking level for the next prompt: `session/set_config_option` (`session/set_model` on an agy that lists models the old way). */
  select: (model: string, effort?: string) => Promise<void>
  /** Opens a turn; resolves at its end and never rejects. */
  prompt: (blocks: AgyBlock[]) => Promise<AgyTurnEnd>
  /** Another prompt into the open turn; false when none is open. */
  steer: (blocks: AgyBlock[]) => boolean
  cancel: () => Promise<void>
  turnOpen: () => boolean
  alive: () => boolean
  pid: () => number | null
  close: () => Promise<void>
}

interface Turn {
  open: number
  cancelled: boolean
  /** The newest answer: a steer retires the prompts before it, and theirs do not count. */
  verdict: { result: unknown } | { error: unknown } | null
  usage: { inputTokens: number; outputTokens: number } | null
  /** The session log's last step before the prompt went out; null when no log is read. */
  startIndex: number | null
  /** The end of what the model said this turn: a refusal's reset time is sometimes only there. */
  said: string
  resolve: (end: AgyTurnEnd) => void
}

const signedOut = (cause: unknown): Error => new Error(`${AGY_SIGNED_OUT}: ${redact(cause instanceof Error ? cause.message : String(cause)).split('\n', 1)[0].slice(0, 300)}`)

const quietCallbacks = new Set<() => void>()
let quietTimer: NodeJS.Timeout | null = null

/** Coalesce every live `agy` handle's 60 s quiet-watch check onto one unref'd interval. */
export function registerAgyQuietWatch(fn: () => void, everyMs = 60_000): () => void {
  quietCallbacks.add(fn)
  if (!quietTimer) {
    quietTimer = setInterval(() => {
      for (const cb of [...quietCallbacks]) {
        if (!quietCallbacks.has(cb)) continue
        try {
          cb()
        } catch (err) {
          console.error('[agy] quiet watch callback error:', err)
        }
      }
    }, everyMs)
    quietTimer.unref?.()
  }
  return () => {
    quietCallbacks.delete(fn)
    if (quietCallbacks.size === 0 && quietTimer) {
      clearInterval(quietTimer)
      quietTimer = null
    }
  }
}

export function agyQuietWatchCount(): number {
  return quietCallbacks.size
}

export async function startAgyEngine(input: AgyEngineInput): Promise<AgyEngine> {
  const { threadId } = input
  const state = newUpdateState()
  const stderrTail: string[] = []
  const asks = new Map<string, JsonRpcId>()
  let nativeId = ''
  let alive = false
  let closing = false
  let muted = false
  let turn: Turn | null = null
  let lastHeard = Date.now()
  let cancelTimer: NodeJS.Timeout | null = null
  let stopQuietWatch: (() => void) | null = null
  let ended: Error | null = null

  const trace = (dir: '→' | '←', what: string): void => {
    if (TRACE) console.log(`[agy] ${threadId} ${dir} ${what}`)
  }

  const rpc = new JsonRpcClient(
    threadId,
    {
      onNotification: (method, params) => {
        lastHeard = Date.now()
        trace('←', method)
        if (method !== 'session/update') return
        // A load's replay: the thread has those rows already; only what the session says of itself is kept.
        if (muted && !/^(?:available_commands|config_option)_update$/.test(String(asRecord(asRecord(params)?.update)?.sessionUpdate))) return
        const { events, replyEnded } = eventsOfUpdate(params, state, nativeId || undefined)
        if (turn) for (const ev of events) if (ev.type === 'message.delta') turn.said = (turn.said + ev.text).slice(-4_000)
        if (events.length || replyEnded) input.onUpdate(events, replyEnded)
      },
      onRequest: (id, method, params) => {
        lastHeard = Date.now()
        trace('←', `${method} #${id}`)
        void onRequest(id, method, params)
      },
      // agy offering a sign-in link in place of an answer: the profile is signed out, and the link goes nowhere.
      onText: (line) => {
        if (!isSignInLink(line)) return
        ended = signedOut('agy asked for a Google sign-in')
        rpc.rejectPending(ended)
        void close()
      }
    },
    { label: 'agy' }
  )
  const request = <T>(method: string, params: unknown, timeoutMs = 0): Promise<T> => {
    trace('→', method)
    return rpc.request<T>(method, params, timeoutMs)
  }

  const onRequest = async (id: JsonRpcId, method: string, params: unknown): Promise<void> => {
    if (method !== 'session/request_permission') {
      await rpc.respondError(id, { code: -32601, message: `Method not found: ${method}` }).catch(() => undefined)
      return
    }
    const ask = permissionOf(params)
    const key = String(id)
    asks.set(key, id)
    const choice = await input.onPermission(ask).catch(() => null)
    // A cancel answered it already.
    if (!asks.delete(key)) return
    lastHeard = Date.now()
    await rpc.respond(id, choice ? selected(choice) : CANCELLED).catch(() => undefined)
  }

  watchChild(
    threadId,
    (line) => rpc.pushLine(line),
    (code) => {
      alive = false
      stopQuietWatch?.()
      stopQuietWatch = null
      const tail = stderrTail.slice(-3).join(' · ')
      const words = `agy exited unexpectedly (${code ?? 'signal'})${tail ? `: ${tail}` : ''}`
      const inTurn = turn !== null
      ended ??= new Error(words)
      rpc.close(ended)
      if (!closing) input.onExit(words, inTurn)
    },
    (line) => {
      // Kept for the exit's words alone, never logged: agy's stderr is its own.
      const text = redact(line.trim())
      if (!text) return
      stderrTail.push(text.slice(0, 300))
      if (stderrTail.length > 20) stderrTail.shift()
    }
  )

  const close = async (): Promise<void> => {
    if (closing) return
    closing = true
    alive = false
    stopQuietWatch?.()
    stopQuietWatch = null
    if (cancelTimer) clearTimeout(cancelTimer)
    rpc.close(ended ?? new Error('agy was put down'))
    await killChild(threadId).catch(() => undefined)
  }

  await spawnChild(threadId, input.binary, input.args, input.cwd, noBrowser(input.env))
  alive = true
  input.onPhase?.('spawned')

  // A prompt left open with nothing coming: nobody to wait for, nothing running.
  // Registered after spawnChild so a spawn failure never leaves a callback in quietCallbacks.
  stopQuietWatch = registerAgyQuietWatch(() => {
    if (!turn || asks.size > 0 || state.openTools.size > 0 || Date.now() - lastHeard < QUIET_MS) return
    ended = new Error(AGY_QUIET)
    rpc.rejectPending(ended)
    void close()
  })

  let handshake: AgyHandshake
  let opened: AgyEngine['opened'] = 'new'
  try {
    handshake = readHandshake(await request('initialize', initializeParams(input.appVersion), INIT_TIMEOUT_MS))
    input.onPhase?.('initialized')
    const session: AgySessionInput = { ...input.session, cwd: input.cwd }

    // The cached sign-in, named before any session call. A signed-out agy refuses this in words that move between
    // versions; the session call's -32000 is the judge, so a refusal here is only noted.
    if (handshake.authMethods.includes(AGY_AUTH_METHOD)) {
      await request('authenticate', { methodId: AGY_AUTH_METHOD }, AUTH_TIMEOUT_MS).catch((refused: unknown) => trace('←', `authenticate refused (${refused instanceof JsonRpcError ? refused.code : 'no answer'})`))
    }
    const withSignIn = <T>(call: Promise<T>): Promise<T> =>
      call.catch((refused: unknown) => {
        throw isSignedOut(refused) ? signedOut(refused) : refused
      })

    let setup: unknown
    if (input.nativeId) {
      const params = sessionParams(session, handshake, input.nativeId)
      const refusals: unknown[] = []
      if (handshake.resume) {
        setup = await withSignIn(request('session/resume', params, SESSION_TIMEOUT_MS)).catch((err: unknown) => void refusals.push(err))
        if (setup !== undefined) opened = 'resumed'
      }
      if (setup === undefined && handshake.load && refusals.every((r) => r instanceof JsonRpcError && !isSessionLost(r))) {
        // A load replays the whole conversation as updates; the thread has those rows already.
        muted = true
        setup = await withSignIn(request('session/load', params, SESSION_TIMEOUT_MS))
          .catch((err: unknown) => void refusals.push(err))
          .finally(() => (muted = false))
        if (setup !== undefined) opened = 'loaded'
      }
      if (setup === undefined) {
        // agy answered and refused the id: it has no such session. Anything else (signed out, a timeout, a dead process) is the start's own failure.
        throw refusals.find((r) => !(r instanceof JsonRpcError)) ?? new AgySessionLost(input.nativeId)
      }
      nativeId = input.nativeId
    } else {
      setup = await withSignIn(request('session/new', sessionParams(session, handshake), SESSION_TIMEOUT_MS))
      opened = 'new'
      nativeId = String(asRecord(setup)?.sessionId ?? '').trim()
      if (!nativeId) throw new Error('agy returned no session id')
    }
    const rec = asRecord(setup) ?? {}
    const options = configOptionsOf(rec.configOptions)
    // An agy that lists its models the old way (`models.availableModels`) gets the one option the new way would name.
    const legacy = asRecord(rec.models)
    state.options = options.length
      ? options
      : legacy
        ? configOptionsOf([{ id: LEGACY_MODEL, type: 'select', currentValue: legacy.currentModelId, options: (Array.isArray(legacy.availableModels) ? legacy.availableModels : []).map((m) => ({ value: asRecord(m)?.modelId, name: asRecord(m)?.name })) }])
        : []
  } catch (err) {
    const cause = ended ?? err
    await close()
    throw cause
  }

  const setOption = async (configId: string, value: string): Promise<void> => {
    if (configId === LEGACY_MODEL) {
      await request('session/set_model', { sessionId: nativeId, modelId: value }, CONTROL_TIMEOUT_MS)
      state.options = state.options.map((o) => (o.id === LEGACY_MODEL ? { ...o, current: value } : o))
      return
    }
    const res = await request('session/set_config_option', { sessionId: nativeId, configId, value }, CONTROL_TIMEOUT_MS)
    const next = configOptionsOf(asRecord(res)?.configOptions)
    state.options = next.length ? next : state.options.map((o) => (o.id === configId ? { ...o, current: value } : o))
  }

  const finish = (t: Turn): void => {
    if (turn === t) turn = null
    if (cancelTimer) clearTimeout(cancelTimer)
    cancelTimer = null
    const now = Date.now()
    const verdict = t.verdict
    let failure: AgyTurnFailure | null = null
    let stopReason: string | undefined
    if (verdict && 'result' in verdict) stopReason = String(asRecord(verdict.result)?.stopReason ?? '') || undefined
    if (t.cancelled) {
      // His stop: whatever the prompt answered, the turn ended because he ended it.
    } else if (verdict && 'error' in verdict) {
      const err = verdict.error
      const words = err instanceof Error ? err.message : String(err)
      if (isSignedOut(err) || words.startsWith(AGY_SIGNED_OUT)) failure = { kind: 'signed-out', message: words.startsWith(AGY_SIGNED_OUT) ? words : signedOut(err).message }
      else if (!(err instanceof JsonRpcError)) failure = { kind: 'error', message: words }
      else failure = turnFailure(undefined, words, now)
    } else {
      const log = input.appDataDir ? sessionLogPath(input.appDataDir, nativeId) : null
      const step = log && t.startIndex !== null ? errorStepAfter(log, t.startIndex) : null
      failure = turnFailure(stopReason, step ?? (stopReason === 'refusal' && t.said ? t.said : null), now)
    }
    t.resolve({ ...(stopReason ? { stopReason } : {}), cancelled: t.cancelled || stopReason === 'cancelled', failure, usage: t.usage })
  }

  const dispatch = (t: Turn, blocks: AgyBlock[]): void => {
    t.open++
    lastHeard = Date.now()
    const settle = (verdict: NonNullable<Turn['verdict']>): void => {
      t.open--
      t.verdict = verdict
      if ('result' in verdict) {
        const usage = promptUsage(verdict.result)
        if (usage) t.usage = { inputTokens: (t.usage?.inputTokens ?? 0) + usage.inputTokens, outputTokens: (t.usage?.outputTokens ?? 0) + usage.outputTokens }
      }
      if (t.open === 0) finish(t)
    }
    request('session/prompt', { sessionId: nativeId, prompt: blocks }).then(
      (result) => settle({ result }),
      (error: unknown) => settle({ error })
    )
  }

  return {
    handshake,
    nativeId,
    opened,
    state,
    async select(model: string, effort?: string): Promise<void> {
      const models = modelOption(state.options) ?? state.options.find((o) => o.id === LEGACY_MODEL)
      if (model && models && models.current !== model) {
        if (!models.choices.some((c) => c.value === model)) throw new Error(modelRefusal(model))
        await setOption(models.id, model)
      }
      // After the model: the levels are the current model's own.
      const levels = thoughtOption(state.options)
      if (effort && levels && levels.current !== effort && levels.choices.some((c) => c.value === effort)) await setOption(levels.id, effort)
    },
    prompt(blocks: AgyBlock[]): Promise<AgyTurnEnd> {
      return new Promise((resolve) => {
        if (!alive) {
          resolve({ cancelled: false, failure: { kind: 'error', message: (ended ?? new Error('agy exited unexpectedly')).message }, usage: null })
          return
        }
        const log = input.appDataDir ? sessionLogPath(input.appDataDir, nativeId) : null
        const t: Turn = { open: 0, cancelled: false, verdict: null, usage: null, startIndex: log ? lastStepIndex(log) : null, said: '', resolve }
        turn = t
        // A new pass starts the board's list empty (todos.ts beginTurn), so a
        // checklist agy repeats at a fresh turn must make a row again; the
        // repeats worth dropping only ever come within one call's frames.
        state.lastPlan = null
        dispatch(t, blocks)
      })
    },
    steer(blocks: AgyBlock[]): boolean {
      if (!turn || turn.cancelled || !alive) return false
      dispatch(turn, blocks)
      return true
    },
    async cancel(): Promise<void> {
      const t = turn
      if (t?.cancelled || !alive) return
      if (t) t.cancelled = true
      // ACP: a cancelled turn's open asks are answered `cancelled`.
      for (const [key, id] of [...asks]) {
        asks.delete(key)
        await rpc.respond(id, CANCELLED).catch(() => undefined)
      }
      // With no prompt open it still ends what agy runs on its own (a command it kept going past its turn).
      trace('→', 'session/cancel')
      await rpc.notify('session/cancel', { sessionId: nativeId }).catch(() => undefined)
      if (!t) return
      cancelTimer = setTimeout(() => {
        if (turn !== t) return
        // agy never answered the cancelled prompt: the turn ends here and the process goes, to be resumed at the next message.
        rpc.rejectPending(new Error('cancelled'))
        void close()
      }, CANCEL_GRACE_MS)
      cancelTimer.unref?.()
    },
    turnOpen: () => turn !== null,
    alive: () => alive,
    pid: () => childPid(threadId),
    close
  }
}
