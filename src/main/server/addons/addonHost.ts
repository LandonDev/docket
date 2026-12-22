import { randomUUID } from 'node:crypto'
import { exposedNames } from '@shared/addons'
import type { AddonRow, AddonStatus, AddonTool } from '@shared/contract-addons'
import { specDigest, type AddonStore } from '../addonStore'
import { harnessEnv } from '../drivers/binaries'
import { answer, Calls, WireGone } from '../gatewayWire'
import { guardInstanceEnv } from '../processGuard'
import {
  ADDON_BASE_ENV_KEYS,
  ADDON_CALL_TIMEOUT_MS,
  ADDON_HOST_EXIT_WINDOW_MS,
  ADDON_HOST_EXITS_BEFORE_DOWN,
  ADDON_HOST_RETRY_MS,
  type AddonCallResult,
  type AddonChildCall,
  type AddonHostLink,
  type AddonLaunch,
  type AddonMainCall,
  type AddonStartState,
  type AddonWireMessage,
  type DownstreamTool,
  type SpawnAddonHost
} from './addonWire'
import { errorResult } from './addonWire'
import { resolveGrant, type AddonGrantSource } from './grants'

/**
 * The add-on host as main sees it (plan section 4): it decides which rows
 * run here, keeps the utility process (addonHostSpawn.ts) running with the
 * current launches, answers its grant asks, writes its statuses and tool
 * lists into the store, and passes calls to it. The gateway's rule for its
 * process applies: an exit is respawned with the launches; three exits in a
 * minute and the host is down, every add-on failed, tried once more after
 * ADDON_HOST_RETRY_MS. Nothing downstream ever runs in this process.
 */

export const ADDON_HOST_DOWN = 'The add-on host kept exiting; it is tried again in 10 minutes'
export const ADDON_HOST_ABSENT = 'Add-ons do not run in this process'

export type AddonHostStore = Pick<AddonStore, 'list' | 'get' | 'onChange' | 'setStatus' | 'status' | 'tools' | 'setTools' | 'previousAddon'>

export interface AddonHostOptions {
  store: AddonHostStore
  /** Absent: no add-on runs on this host (every add-on reads failed, ADDON_HOST_ABSENT); tests pass an in-memory link to runAddonChild. */
  spawnChild?: SpawnAddonHost
  grants: AddonGrantSource
  /** buildInfo.ts hostPlatform() */
  platform: () => string
  /** addonBaseEnv(): ADDON_BASE_ENV_KEYS picked from harnessEnv(), plus the guard's instance mark. */
  baseEnv?: () => Promise<Record<string, string>>
  /** Where a stdio server starts: the host's work root. */
  cwd: () => string
  trace?: boolean
  now?: () => number
  readyTimeoutMs?: number
  retryMs?: number
}

interface ChildState {
  link: AddonHostLink
  calls: Calls<AddonChildCall, AddonWireMessage>
  sent: boolean
  ready: boolean
  pid: number | null
  timer: ReturnType<typeof setTimeout> | null
}

/** What a stdio server starts from: the base keys of the harness environment and the guard's instance mark, never the app's own environment whole. */
export async function addonBaseEnv(): Promise<Record<string, string>> {
  const env = await harnessEnv()
  const out: Record<string, string> = {}
  for (const key of ADDON_BASE_ENV_KEYS) if (env[key] !== undefined) out[key] = env[key]!
  return { ...out, ...guardInstanceEnv() }
}

const goneError = () => new WireGone('the add-on host')

/** Who makes a call, beside how long it may take. */
export interface AddonCallOpts {
  signal?: AbortSignal
  timeoutMs?: number
  /** the calling thread; absent or null: the host's own call (a watch), which no thread asked for */
  sessionId?: string | null
  /** the caller's own row says it is a Work thread: with no gate on this host the call is refused, never run */
  work?: boolean
}

/** One call as the gate reads it. */
export interface GatedCall {
  workspaceGrant?: boolean
  homeRule?: 'runs' | 'held' | 'off'
  /** `homeRule` is only what the tool's hints suggest, none of his. */
  homeUnset?: boolean
  /** Made by one of his own servers on this add-on's sign-in (ownSignIn.ts), not by the add-on. */
  own?: boolean
  row: AddonRow
  tool: string
  args: Record<string, unknown>
  sessionId: string | null
  work: boolean
}

/** The gate's answer: run it (with these arguments, when the gate changed them), or answer this instead and send nothing downstream. */
export type GateAnswer = { run: true; args?: Record<string, unknown> } | { run: false; result: AddonCallResult }

/**
 * The hold's catch (docs/agents/work-outbox.md). Every add-on call from
 * every harness passes `AddonHost.call`, so this is the one place a Work
 * thread's call is run, held for the owner's press, or refused. `peek`
 * answers what `decide` would do and changes nothing: the callers that ask
 * a card first use it to skip a card for a call that will be held anyway.
 */
export interface AddonGate {
  decide(call: GatedCall): GateAnswer | Promise<GateAnswer>
  peek(call: Omit<GatedCall, 'args'> & { args?: GatedCall['args'] }): 'run' | 'hold' | 'refuse'
  /** What stands before a call one of his own servers makes on this add-on's sign-in; throws the words that refuse it. */
  own?(call: GatedCall): Promise<'run' | 'hold' | 'refuse'>
  /** Ask the home of a thread's job again which add-ons its threads have, when it lives on another computer. */
  reask?(sessionId: string): Promise<void>
}

/**
 * An add-on this computer holds no key for, whose calls another of his computers answers under the key it holds (a job's
 * LifeOS: work/lifeos/far.ts). Such a row runs no client here; its tools are the ones that computer listed
 * (`carriedTools`), and a call goes to `call` past the same gate as any other.
 */
export interface AddonCarrier {
  carries(row: AddonRow): boolean
  call(row: AddonRow, tool: string, args: Record<string, unknown>, opts: AddonCallOpts): Promise<AddonCallResult>
}

/** The answer to a Work thread's call on a host where nothing can hold it. */
export const WORK_CALL_UNGATED = 'refused: Work is not running on this host, so nothing can hold this call for the owner; it was not made'

export class AddonHost {
  private child: ChildState | null = null
  private launches: AddonLaunch[] = []
  private exits: number[] = []
  private restarts = 0
  private down = false
  private stopped = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private unsubscribe: (() => void) | null = null
  private readonly listeners = new Set<(addonId: string) => void>()
  private readonly now: () => number

  constructor(private readonly options: AddonHostOptions) {
    this.now = options.now ?? Date.now
  }

  async start(): Promise<void> {
    this.unsubscribe = this.options.store.onChange(() => this.reconcile())
    this.reconcile()
    if (this.options.spawnChild) this.spawn()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.unsubscribe?.()
    if (this.retryTimer) clearTimeout(this.retryTimer)
    const child = this.child
    this.child = null
    if (child) this.dropChild(child)
    this.options.grants.close?.()
  }

  private gate: AddonGate | null = null

  /**
   * Install the hold's catch (work/outbox/ctx.ts, once at boot). The answer
   * is the one door past it: the call the owner pressed Send on. Only the
   * installer holds that door, so no other caller can skip the gate.
   */
  setGate(gate: AddonGate | null): { ungated: (addonId: string, tool: string, args: Record<string, unknown>, opts?: { signal?: AbortSignal; timeoutMs?: number }) => Promise<AddonCallResult> } {
    this.gate = gate
    return { ungated: (addonId, tool, args, opts = {}) => this.send(addonId, tool, args, opts) }
  }

  private observer: ((call: GatedCall, result: AddonCallResult) => void) | null = null

  /**
   * Hears each call the gate let run, with its answer, once that answer is back (work/outbox/ctx.ts installs it: a
   * Work subagent's LifeOS writes say what they made, docs/agents/work-subagent-file.md). Its fault never reaches the call.
   */
  observe(observer: ((call: GatedCall, result: AddonCallResult) => void) | null): void {
    this.observer = observer
  }

  private carrier: AddonCarrier | null = null

  setCarrier(carrier: AddonCarrier | null): void {
    this.carrier = carrier
    this.reconcile()
  }

  /** Whether another of his computers answers this row's calls now. */
  carries(row: AddonRow): boolean {
    return row.enabled && !!this.carrier?.carries(row)
  }

  /**
   * What the computer that answers a carried row said of its tools: the list; `away`, it did not answer, so the list it
   * gave last stays and each call says so; or `refused`, it answers none now.
   */
  carriedTools(addonId: string, said: DownstreamTool[] | { away: string } | { refused: string }): void {
    const { store } = this.options
    const row = store.get(addonId)
    if (!row || !this.carries(row)) return
    if (Array.isArray(said)) this.keepTools(row, said)
    const n = this.tools(addonId).length
    if ('away' in said && n && store.status()[addonId]?.state === 'ready') return
    const detail = 'away' in said ? said.away : 'refused' in said ? said.refused : undefined
    if (detail === undefined || ('away' in said && n)) store.setStatus(addonId, { state: 'ready', tools: n, at: this.now() })
    else {
      const now = store.status()[addonId]
      if (now?.state === 'failed' && now.detail === detail) return
      store.setStatus(addonId, { state: 'failed', tools: 0, detail, at: this.now() })
    }
    this.emit(addonId)
  }

  /** What the gate would do with a call, changing nothing: `run` for a code thread and on a host with no gate and no Work caller. */
  verdict(addonId: string, tool: string, by: { sessionId?: string | null; work?: boolean } = {}): 'run' | 'hold' | 'refuse' {
    const row = this.options.store.get(addonId)
    if (!row) return 'run'
    if (!this.gate) return by.work ? 'refuse' : 'run'
    return this.gate.peek({ row, tool, sessionId: by.sessionId ?? null, work: by.work === true })
  }

  /** `verdict` for a call one of his own servers makes on this add-on's sign-in: Docket sends it itself (drivers/harness/ownServers.ts). */
  async ownVerdict(addonId: string, tool: string, args: Record<string, unknown>, by: { sessionId: string; work: boolean }): Promise<'run' | 'hold' | 'refuse'> {
    const row = this.options.store.get(addonId)
    if (!row || !row.enabled || this.options.store.previousAddon(row)) return 'refuse'
    if (!this.gate?.own) return by.work ? 'refuse' : 'run'
    return this.gate.own({ row, tool, args, ...by })
  }

  /** The add-ons a job's home gives this thread, asked again: nothing to ask where the job lives here. */
  async reask(sessionId: string): Promise<void> {
    await this.gate?.reask?.(sessionId)
  }

  /**
   * One downstream tool call, through the gate. A call the gate holds or
   * refuses never reaches the server: its answer says so. Throws `refused:
   * <add-on> is <state>: <detail>` when the add-on is not ready here; a host
   * that goes away mid-call answers isError naming the add-on.
   */
  async call(addonId: string, tool: string, args: Record<string, unknown>, opts: AddonCallOpts = {}): Promise<AddonCallResult> {
    const row = this.options.store.get(addonId)
    if (!row) throw new Error(`refused: no add-on ${addonId} here`)
    // A provider may still hold a tool it registered before the owner folded this copy.
    const retired = 'This add-on no longer applies to this copy.'
    if (this.options.store.previousAddon(row)) return errorResult(retired)
    const work = opts.work === true
    if (!this.gate) {
      // A Work thread's call with nothing here to hold it: fail closed.
      if (work) return errorResult(WORK_CALL_UNGATED)
      return this.send(addonId, tool, args, opts)
    }
    const answer = await this.gate.decide({ row, tool, args, sessionId: opts.sessionId ?? null, work })
    if (!answer.run) return answer.result
    if (this.options.store.previousAddon(row)) return errorResult(retired)
    const current = this.options.store.get(addonId)
    if (!current || !current.enabled || specDigest(current.spec) !== specDigest(row.spec)) return errorResult(retired)
    const ran = answer.args ?? args
    const result = await this.send(addonId, tool, ran, opts)
    try {
      this.observer?.({ row, tool, args: ran, sessionId: opts.sessionId ?? null, work }, result)
    } catch (err) {
      console.error(`[addons] a call's observer failed for ${row.name}: ${(err as Error).message}`)
    }
    return result
  }

  /** The call itself, past the gate: `call` for one it let run, the installer's door for one the owner pressed. */
  private async send(addonId: string, tool: string, args: Record<string, unknown>, opts: AddonCallOpts): Promise<AddonCallResult> {
    const row = this.options.store.get(addonId)
    if (!row) throw new Error(`refused: no add-on ${addonId} here`)
    if (this.carries(row)) return opts.signal?.aborted ? errorResult('The call was cancelled') : this.carrier!.call(row, tool, args, opts)
    const status = this.options.store.status()[addonId]
    if (status?.state !== 'ready') throw new Error(`refused: ${row.name} is ${status?.state ?? 'starting'}${status?.detail ? `: ${status.detail}` : ''}`)
    const child = this.child
    if (!child?.ready) throw new Error(`refused: ${row.name} is starting: the add-on host is starting`)
    const callId = randomUUID()
    const timeoutMs = opts.timeoutMs ?? ADDON_CALL_TIMEOUT_MS
    const cancel = () => void child.calls.call({ m: 'cancel', callId }).catch(() => {})
    if (opts.signal?.aborted) return errorResult('The call was cancelled')
    opts.signal?.addEventListener('abort', cancel, { once: true })
    try {
      return await child.calls.call<AddonCallResult>({ m: 'call', addonId, tool, arguments: args, callId, timeoutMs }, { timeoutMs: timeoutMs + 5_000 })
    } catch (error) {
      if (error instanceof WireGone) return errorResult(`The add-on host went away during the call to ${row.name}`)
      return errorResult(`${row.name}: ${(error as Error).message}`)
    } finally {
      opts.signal?.removeEventListener('abort', cancel)
    }
  }

  /** The grant of one add-on (or every one, for null) changed: its client asks again. */
  grantsChanged(addonId: string | null): void {
    // A key that came to a carried row, or left it: its client starts here, or stops.
    if (this.carrier) this.reconcile()
    this.post({ t: 'grants.drop', addonId })
  }

  /** Restart one add-on's client now (the settings page's restart button, when it lands). */
  async restart(addonId: string): Promise<void> {
    const child = this.child
    if (child?.ready) await child.calls.call({ m: 'restart', addonId })
  }

  /** This host's tools of one add-on, from the store's cache; [] until it listed. */
  tools(addonId: string): AddonTool[] {
    return this.options.store.tools(addonId)?.tools ?? []
  }

  /** Status or tool changes, after the store has them (exposure.ts and the tools follow this). */
  onChange(fn: (addonId: string) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  status(): { pid: number | null; restarts: number; down: boolean } {
    return { pid: this.child?.ready ? this.child.pid : null, restarts: this.restarts, down: this.down }
  }

  // ── the rows ──────────────────────────────────────────────────────────

  /** Which rows run here, decided without the child; the launch set goes to it whole. */
  private reconcile(): void {
    if (this.stopped) return
    const { store } = this.options
    const rows = store.list()
    const platform = this.options.platform()
    const statuses = store.status()
    const launches: AddonLaunch[] = []
    const set = (row: AddonRow, state: AddonStatus['state'], detail?: string) => {
      const cur = statuses[row.id]
      if (cur?.state === state && cur.detail === detail) return
      store.setStatus(row.id, { state, tools: 0, ...(detail ? { detail } : {}), at: this.now() })
      this.emit(row.id)
    }
    for (const row of rows) {
      if (!row.enabled) set(row, 'off')
      else if (row.spec.platforms && !(row.spec.platforms as string[]).includes(platform)) set(row, 'other-platform')
      else if (this.carries(row)) {
        // The list its computer gave last, until it is asked again (`carriedTools`).
        const known = this.tools(row.id).length
        const state = statuses[row.id]?.state
        if (known ? state === 'ready' || state === 'failed' : state === 'starting' || state === 'failed') continue
        store.setStatus(row.id, { state: known ? 'ready' : 'starting', tools: known, at: this.now() })
        this.emit(row.id)
      } else {
        launches.push({ id: row.id, name: row.name, spec: row.spec, specDigest: specDigest(row.spec) })
        if (!this.options.spawnChild) set(row, 'failed', ADDON_HOST_ABSENT)
        else if (this.down) set(row, 'failed', ADDON_HOST_DOWN)
        else if (!statuses[row.id] || statuses[row.id]!.state === 'off' || statuses[row.id]!.state === 'other-platform') set(row, 'starting')
      }
    }
    const ids = new Set(rows.map((r) => r.id))
    for (const id of Object.keys(statuses))
      if (!ids.has(id)) {
        store.setStatus(id, null)
        this.emit(id)
      }
    const changed = JSON.stringify(launches) !== JSON.stringify(this.launches)
    this.launches = launches
    if (changed) this.post({ t: 'launches', launches })
  }

  private launched(addonId: string): boolean {
    return this.launches.some((l) => l.id === addonId)
  }

  private emit(addonId: string): void {
    for (const fn of this.listeners) {
      try {
        fn(addonId)
      } catch (error) {
        console.error('[addons] listener', error)
      }
    }
  }

  // ── the child ─────────────────────────────────────────────────────────

  private post(message: AddonWireMessage): void {
    if (this.child?.sent) this.child.link.wire.post(message)
  }

  private spawn(): void {
    let link: AddonHostLink
    try {
      link = this.options.spawnChild!()
    } catch (error) {
      this.childGone(null, `could not start (${(error as Error).message})`)
      return
    }
    const child: ChildState = { link, calls: new Calls<AddonChildCall, AddonWireMessage>(link.wire, (_m, ms) => new Error(`the add-on host did not answer in ${Math.round(ms / 1000)} s`)), sent: false, ready: false, pid: null, timer: null }
    this.child = child
    link.wire.onMessage((m) => this.fromChild(child, m))
    link.onExit((code) => this.childGone(child, `exited (${code ?? 'killed'})`))
    const readyMs = this.options.readyTimeoutMs ?? 15_000
    child.timer = setTimeout(() => {
      if (child.ready) return
      link.kill()
      this.childGone(child, `did not start in ${readyMs} ms`)
    }, readyMs)
    this.startState().then(
      (state) => {
        if (this.child !== child) return
        child.sent = true
        link.wire.post({ t: 'start', state })
      },
      (error) => {
        link.kill()
        this.childGone(child, `could not be told what to run (${(error as Error).message})`)
      }
    )
  }

  private async startState(): Promise<AddonStartState> {
    return {
      mainPid: process.pid,
      baseEnv: await (this.options.baseEnv ?? addonBaseEnv)(),
      cwd: this.options.cwd(),
      launches: this.launches,
      trace: this.options.trace ?? process.env.TEMP_CODE_ADDON_TRACE === '1'
    }
  }

  private fromChild(child: ChildState, m: AddonWireMessage): void {
    if (this.child !== child) return
    switch (m.t) {
      case 'ready':
        child.ready = true
        child.pid = m.pid
        if (child.timer) clearTimeout(child.timer)
        child.timer = null
        return
      case 'event': {
        const event = m.event
        if (!this.launched(event.addonId)) return
        if (event.e === 'status') {
          this.options.store.setStatus(event.addonId, event.status)
          this.emit(event.addonId)
        } else if (event.e === 'tools') {
          const row = this.options.store.get(event.addonId)
          if (!row || specDigest(row.spec) !== event.specDigest) return
          this.keepTools(row, event.tools)
          this.emit(row.id)
        } else {
          const id = event.addonId
          void (async () => {
            try {
              await this.options.grants.refresh?.(id)
            } catch (error) {
              console.warn(`[addons] could not refresh the grant of ${id}: ${(error as Error).message}`)
            }
            this.grantsChanged(id)
          })()
        }
        return
      }
      case 'ask':
        answer(child.link.wire, m.id, () => this.answerChild(m.call as AddonMainCall))
        return
      case 'reply':
        child.calls.settle(m)
        return
    }
  }

  private keepTools(row: AddonRow, tools: DownstreamTool[]): void {
    const names = exposedNames(row.name, tools)
    this.options.store.setTools(
      row.id,
      tools.map((t) => ({ name: t.name, exposed: names.get(t.name)!, description: t.description, inputSchema: t.inputSchema, ...(t.readOnly !== undefined ? { readOnly: t.readOnly } : {}) })),
      undefined,
      Object.fromEntries(tools.flatMap((t) => (t.hints ? [[t.name, t.hints]] : [])))
    )
  }

  /** The only place a grant value leaves main: the answer to the child's ask, read fresh. */
  private async answerChild(call: AddonMainCall): Promise<unknown> {
    const row = this.options.store.get(call.addonId)
    if (!row) throw new Error(`no add-on ${call.addonId}`)
    return resolveGrant(row.spec, await this.options.grants.read(call.addonId))
  }

  private dropChild(child: ChildState): void {
    if (child.timer) clearTimeout(child.timer)
    child.calls.failAll(goneError())
    child.link.kill()
    try {
      child.link.wire.close()
    } catch {
      // already closed
    }
  }

  private childGone(child: ChildState | null, why: string): void {
    if (child) {
      if (this.child !== child) return
      this.child = null
      this.dropChild(child)
    }
    if (this.stopped) return
    const now = this.now()
    this.exits = [...this.exits.filter((t) => now - t < ADDON_HOST_EXIT_WINDOW_MS), now]
    if (this.exits.length >= ADDON_HOST_EXITS_BEFORE_DOWN) {
      console.warn(`[addons] the add-on host ${why}, ${this.exits.length} times in a minute: add-ons stay down for ${Math.round((this.options.retryMs ?? ADDON_HOST_RETRY_MS) / 60_000)} minutes`)
      this.down = true
      for (const launch of this.launches) {
        this.options.store.setStatus(launch.id, { state: 'failed', tools: 0, detail: ADDON_HOST_DOWN, at: this.now() })
        this.emit(launch.id)
      }
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null
        if (this.stopped) return
        this.down = false
        this.exits = []
        this.spawn()
      }, this.options.retryMs ?? ADDON_HOST_RETRY_MS)
      this.retryTimer.unref?.()
      return
    }
    this.restarts++
    console.warn(`[addons] the add-on host ${why}; respawning`)
    this.spawn()
  }
}
